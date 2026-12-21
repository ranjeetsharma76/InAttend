import {readSetupState} from './bootstrap-discovery.js';

// Keep the original SQL Server startup checks, and close its pools on every failure.
export async function readMssqlStartupState(db,{production,setupKey}){
 try{
  const state=await readSetupState(db);
  if(production&&state.setupRecoveryRequired)throw new Error('Existing organization or tenant data requires administrator recovery before setup.');
  if(production&&!state.activeSystemAdminCount&&(state.userCount>0||String(setupKey||'').length<32))throw new Error('Production requires an active company-wide System Administrator, or an empty database and INATTEND_SETUP_KEY of at least 32 characters for initial setup.');
  return state;
 }catch(error){try{await db.close()}catch{}throw error}
}
