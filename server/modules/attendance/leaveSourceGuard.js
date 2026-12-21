// Translate only the known 0112 source-guard rejection; unrelated SQL errors
// must retain their original behavior and must not be reported as sealed.
export async function withLeaveSourceGuard(operation) {
  try { return await operation(); }
  catch (error) {
    const number=error?.number ?? error?.originalError?.info?.number;
    const message=error?.originalError?.info?.message ?? error?.message;
    if(number===51000 && (message==='Sealed period source is locked or request date is invalid' ||
        message==='Sealed period source is locked or request period is invalid')) {
      throw Object.assign(new Error('This request affects a sealed period or has an invalid date or period.'),{status:409});
    }
    throw error;
  }
}
