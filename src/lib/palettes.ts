// Enterprise palettes (reference: display preferences screen). chrome = header/sidebar, primary/secondary = accents.
export type PaletteId='classic'|'midnight'|'sapphire'|'graphite'|'oxford'|'indigo'|'ocean'|'platinum';
export const palettes:{id:PaletteId;label:string;chrome:string;primary:string;secondary:string}[]=[
 {id:'classic',label:'Classic Enterprise',chrome:'#134e48',primary:'#0F766E',secondary:'#EA580C'},
 {id:'midnight',label:'Midnight Enterprise',chrome:'#1e2a44',primary:'#2563EB',secondary:'#38BDF8'},
 {id:'sapphire',label:'Sapphire & Ice',chrome:'#1e3a8a',primary:'#1D4ED8',secondary:'#0EA5E9'},
 {id:'graphite',label:'Graphite & Emerald',chrome:'#3f3f46',primary:'#047857',secondary:'#10B981'},
 {id:'oxford',label:'Oxford Blue & Copper',chrome:'#1e3a5f',primary:'#1E3A5F',secondary:'#B45309'},
 {id:'indigo',label:'Indigo & Lavender',chrome:'#312e81',primary:'#4338CA',secondary:'#A78BFA'},
 {id:'ocean',label:'Ocean Blue & Turquoise',chrome:'#0c4a6e',primary:'#0369A1',secondary:'#0D9488'},
 {id:'platinum',label:'Platinum & Cobalt',chrome:'#475569',primary:'#1D4ED8',secondary:'#64748B'}
];
const legacy:Record<string,PaletteId>={teal:'classic',blue:'midnight',orange:'oxford'};
export const paletteId=(p?:string):PaletteId=>(palettes.some(x=>x.id===p)?p:legacy[p||'']||'classic') as PaletteId;
