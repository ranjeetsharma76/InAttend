import {cloneElement,isValidElement,useId,type ReactElement,type ReactNode} from 'react';

/**
 * Standardized accessible form field wrapper (Spec §4.2).
 * Automatically generates a stable unique ID and wires label htmlFor, input id,
 * and aria-describedby for helper/error messages (WCAG AA click-to-focus & screen readers).
 */
export function FormField({
  label,
  hint,
  error,
  required,
  id: explicitId,
  children,
}:{
  label:string;
  hint?:string;
  error?:string;
  required?:boolean;
  id?:string;
  children:ReactElement<Record<string,unknown>>|ReactNode;
}){
  const autoId=useId();
  const fieldId=explicitId||autoId;
  const hintId=hint?`${fieldId}-hint`:undefined;
  const errId=error?`${fieldId}-err`:undefined;
  const describedBy=[errId,hintId].filter(Boolean).join(' ')||undefined;

  const wired=isValidElement(children)
    ? cloneElement(children as ReactElement<Record<string,unknown>>,{
        id:fieldId,
        'aria-describedby':describedBy,
        'aria-invalid':error?true:undefined,
      })
    : children;

  return <div className="form-field" style={{display:'flex',flexDirection:'column',gap:4}}>
    <label htmlFor={fieldId} style={{margin:0,fontSize:12,fontWeight:600,color:'var(--ink-2, #334155)'}}>
      {label}{required&&<span aria-hidden="true" style={{color:'#dc2626',marginLeft:2}}>*</span>}
    </label>
    {wired}
    {error&&<span id={errId} role="alert" style={{fontSize:11,color:'#dc2626'}}>{error}</span>}
    {hint&&!error&&<span id={hintId} style={{fontSize:11,color:'var(--muted)'}}>{hint}</span>}
  </div>;
}
