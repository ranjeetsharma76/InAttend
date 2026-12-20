import type {jsPDF} from 'jspdf';
import {needsDarkLogoBackground} from './logoContrast';

export function drawPdfHeaderText(pdf:jsPDF,text:string,x:number,y:number,maxWidth:number){
 let line=text;
 while(line.length>1&&pdf.getTextWidth(line)>maxWidth)line=line.slice(0,-1);
 if(line!==text){while(line.length>1&&pdf.getTextWidth(`${line}...`)>maxWidth)line=line.slice(0,-1);line+='...'}
 pdf.text(line,x,y);
}

// Embedded PNG/WebP avoids fetching remote URLs and supports wide, transparent marks.
export async function drawPdfCompanyLogo(pdf:jsPDF,x:number,y:number,src?:string|null):Promise<number>{
 if(!src||!/^data:image\/(?:png|webp);base64,[A-Za-z0-9+/=]+$/i.test(src))return 0;
 try{
  const image=new Image();
  await new Promise<void>((resolve,reject)=>{image.onload=()=>resolve();image.onerror=()=>reject(new Error('Invalid company logo'));image.src=src});
  const sample=document.createElement('canvas');sample.width=80;sample.height=40;
  const sampleCtx=sample.getContext('2d',{willReadFrequently:true});if(!sampleCtx)return 0;
  sampleCtx.drawImage(image,0,0,80,40);
  const pixels=sampleCtx.getImageData(0,0,80,40).data;
  const canvas=document.createElement('canvas');canvas.width=384;canvas.height=152;
  const ctx=canvas.getContext('2d');if(!ctx)return 0;
  ctx.fillStyle=needsDarkLogoBackground(pixels)?'#0f172a':'#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);
  const scale=Math.min(360/image.naturalWidth,128/image.naturalHeight);
  const width=image.naturalWidth*scale,height=image.naturalHeight*scale;
  ctx.drawImage(image,(384-width)/2,(152-height)/2,width,height);
  pdf.addImage(canvas.toDataURL('image/png'),'PNG',x,y,96,38);
  return 96;
 }catch{return 0}
}

// Vector Time-Arc mark stays sharp in exported and printed PDFs.
export function drawPdfBrandMark(pdf:jsPDF,x:number,y:number,size=24){
 const s=size/32,p=(n:number)=>n*s;
 pdf.setFillColor(13,148,136);pdf.roundedRect(x,y,size,size,p(7.5),p(7.5),'F');
 pdf.setDrawColor(255,255,255);pdf.setLineWidth(p(3.2));pdf.setLineCap('round');pdf.setLineJoin('round');
 pdf.path([
  {op:'m',c:[x+p(16),y+p(6.8)]},
  {op:'c',c:[x+p(10.919),y+p(6.8),x+p(6.8),y+p(10.919),x+p(6.8),y+p(16)]},
  {op:'c',c:[x+p(6.8),y+p(21.081),x+p(10.919),y+p(25.2),x+p(16),y+p(25.2)]},
  {op:'c',c:[x+p(21.081),y+p(25.2),x+p(25.2),y+p(21.081),x+p(25.2),y+p(16)]},
 ]).stroke();
 pdf.setDrawColor(45,212,191);pdf.setLineWidth(p(3));
 pdf.line(x+p(11.8),y+p(14.8),x+p(14.8),y+p(17.8));pdf.line(x+p(14.8),y+p(17.8),x+p(24.4),y+p(8.2));
}
