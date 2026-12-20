// The legacy unique constraint reserves employee/date even after cancellation.
// Fail explicitly until a migration can introduce independent roster identities.
export async function assertRosterSlotAvailable(q,company,employee,date){
 const cancelled=await q("SELECT id FROM shift_rosters WHERE company_id=? AND employee_id=? AND shift_date=? AND status='Cancelled' LIMIT 1",[company,employee,date]);
 if(cancelled.length)throw Object.assign(new Error('A cancelled roster still reserves this date. Creating a replacement is not yet supported.'),{status:409,code:'CANCELLED_ROSTER_SLOT_RESERVED'});
}
