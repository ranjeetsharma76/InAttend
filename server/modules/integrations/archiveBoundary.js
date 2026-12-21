// Company permissions do not establish authority over organization-wide data.
// Keep shared mutations and destructive removal closed until a separately
// provisioned organization principal and archive lifecycle are available.
export function requireCompanyOwnedIntegration(companyId){
 if(companyId===null||companyId===undefined||companyId==='')throw Object.assign(new Error('Organization-wide integration changes require verified organization-level authorization.'),{status:409,code:'ORGANIZATION_AUTHORIZATION_UNAVAILABLE'});
}

export function rejectIntegrationDeletion(){
 throw Object.assign(new Error('Removal is unavailable until the integration archive workflow is configured.'),{status:409,code:'INTEGRATION_ARCHIVE_UNAVAILABLE'});
}

export function requireEnabledConnection(connection){
 if(!(connection?.is_enabled===true||connection?.is_enabled===1||connection?.is_enabled==='1'))throw Object.assign(new Error('The integration connection is disabled.'),{status:409,code:'INTEGRATION_CONNECTION_DISABLED'});
}
