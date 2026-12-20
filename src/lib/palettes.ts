// Enterprise palettes (reference: display preferences screen).
// chrome = header/sidebar base, primary/secondary = UI accents, navStart/navEnd = active sidebar highlight gradient.
export type PaletteId='classic'|'midnight'|'executive'|'sapphire'|'graphite'|'oxford'|'indigo'|'ocean'|'platinum';
export interface EnterprisePalette{
 id:PaletteId;
 label:string;
 chrome:string;
 primary:string;
 secondary:string;
 navStart:string;
 navEnd:string;
}
export const palettes:EnterprisePalette[]=[
 {id:'midnight',label:'Midnight Navy & Teal',chrome:'#0F172A',primary:'#0D9488',secondary:'#14B8A6',navStart:'#0D9488',navEnd:'#0F766E'},
 {id:'executive',label:'Executive Teal & Slate',chrome:'#10203a',primary:'#0F766E',secondary:'#38BDF8',navStart:'#0f766e',navEnd:'#0284c7'},
 {id:'classic',label:'Classic Enterprise',chrome:'#134e48',primary:'#0F766E',secondary:'#EA580C',navStart:'#0D9488',navEnd:'#0F766E'},
 {id:'sapphire',label:'Sapphire & Teal',chrome:'#0F172A',primary:'#0284C7',secondary:'#0D9488',navStart:'#0284C7',navEnd:'#0D9488'},
 {id:'graphite',label:'Graphite & Emerald',chrome:'#3f3f46',primary:'#047857',secondary:'#10B981',navStart:'#059669',navEnd:'#0f766e'},
 {id:'oxford',label:'Oxford & Copper',chrome:'#1e3a5f',primary:'#0F766E',secondary:'#B45309',navStart:'#0e7490',navEnd:'#0f766e'},
 {id:'indigo',label:'Deep Slate & Violet',chrome:'#1E1B4B',primary:'#0D9488',secondary:'#8B5CF6',navStart:'#0D9488',navEnd:'#7C3AED'},
 {id:'ocean',label:'Ocean & Turquoise',chrome:'#0c4a6e',primary:'#0369A1',secondary:'#0D9488',navStart:'#0d9488',navEnd:'#0369a1'},
 {id:'platinum',label:'Platinum & Teal',chrome:'#334155',primary:'#0D9488',secondary:'#64748B',navStart:'#0D9488',navEnd:'#334155'}
];
const legacy:Record<string,PaletteId>={teal:'classic',blue:'midnight',orange:'oxford'};
export const paletteId=(p?:string):PaletteId=>(palettes.some(x=>x.id===p)?p:legacy[p||'']||'midnight') as PaletteId;
