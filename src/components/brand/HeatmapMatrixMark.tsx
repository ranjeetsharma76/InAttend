export function HeatmapMatrixMark({size=22,muted=false}:{size?:number;muted?:boolean}){
 return <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" opacity={muted ? 0.72 : 1}>{[2,12,22].flatMap(y=>[2,12,22].map(x=><rect key={`${x}-${y}`} x={x} y={y} width="8" height="8" rx="2" fill={x===22&&y===2?'#2DD4BF':'#0D9488'}/>))}<path d="M23.8 6.1 L25.3 7.6 L28.4 4.5" stroke="#FFFFFF" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" fill="none"/></svg>;
}
