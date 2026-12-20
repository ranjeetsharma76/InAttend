export function PortalChevronMark({size=20,tone='dark'}:{size?:number;tone?:'dark'|'light'}){
 return <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true"><polygon points="4,5 10,5 20,16 10,27 4,27 14,16" fill={tone==='light'?'#FFFFFF':'#0D9488'}/><polygon points="12,5 18,5 28,16 18,27 12,27 22,16" fill="#2DD4BF"/></svg>;
}
