import {createSingleIdentityCompanyResolver} from './mssql-single-identity-routing.js';

export function singleIdentityCompanyIds(env=process.env){
 if(env.INATTEND_SINGLE_SQL_IDENTITY===undefined||env.INATTEND_SINGLE_SQL_IDENTITY==='')return undefined;
 if(env.INATTEND_SINGLE_SQL_IDENTITY!=='1'||env.DB_PROVIDER!=='mssql'||env.INATTEND_TRUSTED_TENANT_ROUTING!=='1'||env.INATTEND_COMPANY_DB_URLS||env.INATTEND_BOOTSTRAP_DATABASE_URL)throw new Error('Invalid single-identity database configuration.');
 let ids;try{ids=JSON.parse(env.INATTEND_SINGLE_SQL_COMPANIES)}catch{throw new Error('Invalid single-identity company inventory.')}
 const resolver=createSingleIdentityCompanyResolver({connection:'configured',companyIds:ids});
 return resolver.companyIds();
}
