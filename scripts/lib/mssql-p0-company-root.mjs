import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Operates only through the already ownership-guarded fixture connection.
export async function verifyP0CompanyRoot({q,counter,companyA,companyB}) {
 await q(0,`CREATE SECURITY POLICY dbo.p0_companies_scope
ADD FILTER PREDICATE dbo.inattend_company_scope_authorized(id) ON dbo.companies,
ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(id) ON dbo.companies AFTER INSERT,
ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(id) ON dbo.companies AFTER UPDATE,
ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(id) ON dbo.companies BEFORE UPDATE,
ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(id) ON dbo.companies BEFORE DELETE
WITH (STATE=ON, SCHEMABINDING=ON)`);
 for(const [index,own,other] of [[1,companyA,companyB],[2,companyB,companyA]]){
  assert.deepEqual((await q(index,'SELECT id FROM dbo.companies')).map(row=>row.id),[own]);
  assert.equal((await q(index,'SELECT id FROM dbo.companies WHERE id=?',[other])).length,0);
  assert.equal((await q(index,'UPDATE dbo.companies SET name=name WHERE id=?; SELECT @@ROWCOUNT AS affected',[own]))[0].affected,1);
  assert.equal((await q(index,'UPDATE dbo.companies SET name=name WHERE id=?; SELECT @@ROWCOUNT AS affected',[other]))[0].affected,0);
  await assert.rejects(q(index,'INSERT INTO dbo.companies(id,name,created_at) VALUES(?,?,?)',[randomUUID(),'Unassigned fixture',new Date().toISOString()]),
   error=>(error.number??error.originalError?.info?.number)===33504);
 }
 assert.equal(Number((await counter()).company_count),2);
}
