import {Calendar} from 'lucide-react';
import {useEffect,useRef,useState} from 'react';

export function isoToDmy(iso?:string|null):string{
  if(!iso||!/^\d{4}-\d{2}-\d{2}$/.test(iso))return '';
  const [y,m,d]=iso.split('-');
  return `${d}-${m}-${y}`;
}

export function dmyToIso(dmy:string):{iso:string;valid:boolean;empty:boolean}{
  const raw=dmy.trim();
  if(!raw)return {iso:'',valid:true,empty:true};
  const m=raw.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if(!m)return {iso:'',valid:false,empty:false};
  const dd=Number(m[1]),mm=Number(m[2]),yyyy=Number(m[3]);
  if(yyyy<1920||mm<1||mm>12||dd<1||dd>31)return {iso:'',valid:false,empty:false};
  const iso=`${String(yyyy).padStart(4,'0')}-${String(mm).padStart(2,'0')}-${String(dd).padStart(2,'0')}`;
  const dt=new Date(`${iso}T00:00:00.000Z`);
  const todayIso=new Date().toISOString().slice(0,10);
  if(!Number.isFinite(dt.getTime())||dt.toISOString().slice(0,10)!==iso||iso>todayIso){
    return {iso:'',valid:false,empty:false};
  }
  return {iso,valid:true,empty:false};
}

export function DobInput({
  value,
  onChange,
  label='Date of birth (DOB)',
  id,
  disabled=false,
}:{
  value:string;
  onChange:(iso:string)=>void;
  label?:string;
  id?:string;
  disabled?:boolean;
}){
  const [text,setText]=useState(()=>isoToDmy(value));
  const [invalid,setInvalid]=useState(false);
  const pickerRef=useRef<HTMLInputElement>(null);

  useEffect(()=>{
    setText(isoToDmy(value));
    setInvalid(false);
  },[value]);

  function handleTextChange(raw:string){
    setText(raw);
    const parsed=dmyToIso(raw);
    if(parsed.empty){
      setInvalid(false);
      onChange('');
    }else if(parsed.valid){
      setInvalid(false);
      onChange(parsed.iso);
    }else{
      setInvalid(raw.trim().length>=8);
    }
  }

  function handleBlur(){
    const parsed=dmyToIso(text);
    if(parsed.empty){
      setInvalid(false);
      onChange('');
    }else if(parsed.valid){
      setInvalid(false);
      setText(isoToDmy(parsed.iso));
      onChange(parsed.iso);
    }else{
      setInvalid(true);
    }
  }

  function openPicker(){
    const el=pickerRef.current;
    if(!el)return;
    if(typeof el.showPicker==='function'){
      try{el.showPicker();return}catch{}
    }
    el.focus();
  }

  return <label htmlFor={id}>
    {label}
    <div style={{display:'flex',gap:6,alignItems:'center'}}>
      <input
        id={id}
        type="text"
        value={text}
        disabled={disabled}
        onChange={e=>handleTextChange(e.target.value)}
        onBlur={handleBlur}
        placeholder="DD-MM-YYYY"
        inputMode="numeric"
        maxLength={10}
        aria-invalid={invalid||undefined}
        style={{flex:1}}
      />
      <div style={{position:'relative',display:'inline-flex',alignItems:'center'}}>
        <button
          type="button"
          className="button sm"
          disabled={disabled}
          onClick={openPicker}
          title="Pick date from calendar"
          aria-label="Pick date of birth from calendar"
          style={{height:34,padding:'0 10px'}}
        >
          <Calendar size={14}/>
        </button>
        <input
          ref={pickerRef}
          type="date"
          value={value}
          disabled={disabled}
          max={new Date().toISOString().slice(0,10)}
          min="1920-01-01"
          onChange={e=>{
            const next=e.target.value;
            setInvalid(false);
            setText(isoToDmy(next));
            onChange(next);
          }}
          aria-label="Date of birth calendar picker"
          tabIndex={-1}
          style={{position:'absolute',inset:0,opacity:0,width:'100%',height:'100%',cursor:disabled?'not-allowed':'pointer'}}
        />
      </div>
    </div>
    {invalid?<small className="tone-bad" style={{fontSize:11}}>Use DD-MM-YYYY (e.g. 15-08-1994) or select from the calendar.</small>:<small className="muted" style={{fontSize:11}}>Type DD-MM-YYYY or use the calendar popup · auto-syncs Upcoming Birthdays</small>}
  </label>;
}
