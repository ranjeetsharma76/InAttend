import {requestScopedDb} from '../../db-scoped-view.js';
import { z } from 'zod';
import { CODE_MAPPING_CATEGORIES, EXTERNAL_SOURCES } from '../../../shared/integrations/constants.js';
import { requireModule } from '../flags/requireModule.js';
import { isFlagActive } from '../flags/flagsCache.js';
import { detectUnmappedCandidates, upsertCodeMapping } from './codeMappingsHelper.js';
import {listCompanyMappingsScoped} from './companyMappingReadService.js';
import {writeCompanyMapping} from './companyMappingWriteService.js';
import {writeSingleIdentityMapping} from './singleIdentityMappingWrite.js';
import {requireCompanyOwnedIntegration,rejectIntegrationDeletion} from './archiveBoundary.js';
import {changeIntegrationArchive} from './archiveService.js';

const fail = (message, status, code) => Object.assign(new Error(message), { status, code });

const mappingInputSchema = z.object({
  scope: z.enum(['tenant', 'company']).optional().default('tenant'),
  externalSource: z.enum(EXTERNAL_SOURCES),
  category: z.enum(CODE_MAPPING_CATEGORIES),
  externalCode: z.string().trim().min(1).max(128),
  internalCode: z.string().trim().min(1).max(128),
  isActive: z.boolean().optional().default(true),
  rowVersion: z.coerce.number().int().min(1).optional(),
});

export function registerCodeMappingsRoutes(app, { db, auth, can, wrap, audit }) {
  const canCfg = can('company.configure', 'people.write', 'payroll.prepare');
  const gateEither = (req, res, next) => {
    if (isFlagActive(req.moduleState, 'INT_HRIS_SYNC') || isFlagActive(req.moduleState, 'INT_PAYROLL_CONNECTOR')) {
      return next();
    }
    return requireModule(db, 'INT_HRIS_SYNC')(req, res, next);
  };

  // Static subpaths MUST be registered before /:id parameterized routes
  app.get('/api/integrations/code-mappings/unmapped', auth, gateEither, canCfg, wrap(async (req, res) => {
    const tenantId = req.user.tenant_id||req.user.home_company_id|| req.user.company_id;
    const unmapped = await detectUnmappedCandidates(requestScopedDb(db,req.user).query, tenantId, req.user.company_id,db);
    res.json({ unmapped });
  }));

  app.get('/api/integrations/code-mappings', auth, gateEither, canCfg, wrap(async (req, res) => {
    const query={...req.query};if(query.q!==undefined&&query.search===undefined)query.search=query.q;delete query.q;
    const result=await listCompanyMappingsScoped({db,user:req.user,query});
    res.json({
      archiveSupported: db.provider==='sqlite'||(db.provider==='mssql'&&(db.singleIdentityRouting||typeof db.orgArchiveIdentity==='function')),
      ...result,
    });
  }));

  app.post('/api/integrations/code-mappings', auth, gateEither, canCfg, wrap(async (req, res) => {
    const input = mappingInputSchema.parse(req.body);
    if(input.scope==='tenant')requireCompanyOwnedIntegration(null);
    if(db.provider==='mssql')return res.status(201).json(await (db.singleIdentityRouting?writeSingleIdentityMapping({db,user:req.user,input,audit,sessionTokenHash:req.sessionTokenHash}):writeCompanyMapping({db,user:req.user,input,sessionTokenHash:req.sessionTokenHash})));
    let created;
    await db.scopedTransaction(req.user, async q => {
      created = await upsertCodeMapping(q, req.user, input);
      await audit(q, req.user, 'integration.code_mapping_created', `${input.externalSource}:${input.category}:${input.externalCode}`);
    });
    res.status(201).json(created);
  }));

  app.put('/api/integrations/code-mappings/:id', auth, gateEither, canCfg, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const input = mappingInputSchema.parse(req.body);
    if(db.provider==='mssql')return res.json(await (db.singleIdentityRouting?writeSingleIdentityMapping({db,user:req.user,input,id,audit,sessionTokenHash:req.sessionTokenHash}):writeCompanyMapping({db,user:req.user,input,id,sessionTokenHash:req.sessionTokenHash})));
    const tenantId = req.user.tenant_id||req.user.home_company_id|| req.user.company_id;
    const now = new Date().toISOString();
    let nextVer = 1;

    await db.scopedTransaction(req.user, async q => {
      const rows = await q('SELECT id, company_id, row_version, archived_at FROM external_code_mappings WHERE id=? AND tenant_id=? AND (company_id IS NULL OR company_id=?)', [id, tenantId,req.user.company_id]);
      if (!rows.length) throw fail('Code mapping not found.', 404, 'NOT_FOUND');
      requireCompanyOwnedIntegration(rows[0].company_id);
      if(rows[0].archived_at)throw fail('Restore the mapping before editing.',409,'INTEGRATION_ARCHIVED');
      const curVer = Number(rows[0].row_version || 1);
      if (input.rowVersion !== undefined && curVer !== input.rowVersion) {
        throw fail('Code mapping was updated by another administrator.', 409, 'VERSION_CONFLICT');
      }
      nextVer = curVer + 1;
      await q(
        `UPDATE external_code_mappings
         SET external_source=?, category=?, external_code=?, internal_code=?, is_active=?, row_version=?, updated_by=?, updated_at=?
         WHERE id=? AND tenant_id=? AND (company_id IS NULL OR company_id=?)`,
        [input.externalSource, input.category, input.externalCode, input.internalCode, input.isActive ? 1 : 0, nextVer, req.user.id, now, id, tenantId,req.user.company_id]
      );
      await audit(q, req.user, 'integration.code_mapping_updated', `${id}:${input.externalCode}`);
    });

    res.json({ id, ...input, rowVersion: nextVer, updatedAt: now });
  }));

  for(const action of ['archive','restore'])app.post(`/api/integrations/code-mappings/:id/${action}`,auth,gateEither,canCfg,wrap(async(req,res)=>{
    const id=z.string().uuid().parse(req.params.id);
    res.json(await changeIntegrationArchive({db,user:req.user,sessionTokenHash:req.sessionTokenHash,id,kind:'mapping',restore:action==='restore',body:req.body,audit}));
  }));

  app.delete('/api/integrations/code-mappings/:id', auth, gateEither, canCfg, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    // SQL Server has no destructive mapping operation; do not read the base
    // table merely to distinguish whether an inaccessible record exists.
    if(db.provider==='mssql')rejectIntegrationDeletion();
    const tenantId = req.user.tenant_id||req.user.home_company_id|| req.user.company_id;
    await db.scopedTransaction(req.user, async q => {
      const rows = await q('SELECT id FROM external_code_mappings WHERE id=? AND tenant_id=? AND (company_id IS NULL OR company_id=?)', [id, tenantId,req.user.company_id]);
      if (!rows.length) throw fail('Code mapping not found.', 404, 'NOT_FOUND');
      rejectIntegrationDeletion();
    });
    res.status(204).end();
  }));
}
