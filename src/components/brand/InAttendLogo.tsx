type Variant='navbar'|'full-dark'|'full-light'|'icon'|'mono'|'watermark';
export function InAttendLogo({variant='icon',size,className}:{variant?:Variant;size?:number;className?:string}){
 const mark=variant==='icon'||variant==='mono'||variant==='watermark',light=variant==='full-light',mono=variant==='mono',wire=variant==='watermark';
 const stroke=mono?'#0F172A':'#FFFFFF',check=mono?'#0F172A':'#2DD4BF';
 return <svg className={className} width={size||(mark?32:variant==='navbar'?132:170)} height={mark?(size||32):36} viewBox={mark?'0 0 32 32':variant==='navbar'?'0 0 132 36':'0 0 170 36'} role="img" aria-label="inAttend">
  <g transform={mark?undefined:'translate(0 2)'} opacity={wire ? 0.18 : 1}>
   {!wire&&<rect x={mono?1:0} y={mono?1:0} width={mono?30:32} height={mono?30:32} rx={mono?7:8} fill={mono?'#FFFFFF':'#10283B'} stroke={mono?'#0F172A':undefined} strokeWidth={mono?2:undefined}/>}
   <path d="M16 6.5 A9.5 9.5 0 1 0 25.5 16" stroke={wire?'#0D9488':stroke} strokeWidth={wire?1.6:3.2} strokeLinecap="round" fill="none"/>
   <path d="M11.5 15 L14.7 18.2 L24.4 8.5" stroke={wire?'#0D9488':check} strokeWidth={wire?1.6:3} strokeLinecap="round" strokeLinejoin="round" fill="none"/>
  </g>
  {!mark&&<><text x="42" y={variant==='navbar'?24.5:21} fontFamily="'Plus Jakarta Sans', Inter, system-ui, -apple-system, sans-serif" fontSize={variant==='navbar'?19:18.5} letterSpacing="-0.02em"><tspan fill={light?'#0D9488':'#2DD4BF'} fontWeight="500">in</tspan><tspan fill={light?'#0F172A':'#FFFFFF'} fontWeight="700">Attend</tspan></text>{variant!=='navbar'&&<text x="42" y="32" fill={light?'#64748B':'#94A3B8'} fontFamily="'Plus Jakarta Sans', Inter, system-ui, sans-serif" fontSize="6.5" letterSpacing="0.11em" fontWeight="600">WORKFORCE PLATFORM</text>}</>}
 </svg>;
}
