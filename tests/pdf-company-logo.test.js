import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';

async function loadPdfBrand(){
 const contrast=await readFile(new URL('../src/lib/logoContrast.ts',import.meta.url),'utf8');
 const options={compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}};
 const contrastUrl=`data:text/javascript;base64,${Buffer.from(ts.transpileModule(contrast,options).outputText).toString('base64')}`;
 const source=await readFile(new URL('../src/lib/pdfBrand.ts',import.meta.url),'utf8');
 const js=ts.transpileModule(source,options).outputText.replace("'./logoContrast'",`'${contrastUrl}'`);
 return import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
}

test('PDF company logo preserves aspect ratio, chooses contrast and falls back on invalid images',async()=>{
 const {drawPdfCompanyLogo}=await loadPdfBrand();
 const oldImage=globalThis.Image,oldDocument=globalThis.document,draws=[],fills=[],pdfImages=[];let brightness=255;
 try{
  globalThis.Image=class {naturalWidth=400;naturalHeight=100;set src(_value){queueMicrotask(()=>this.onload())}};
  globalThis.document={createElement(){return {getContext(){return {drawImage(...args){draws.push(args)},getImageData(){return {data:new Uint8ClampedArray(Array.from({length:48},(_,i)=>i%4===3?255:brightness))}},fillRect(){fills.push(this.fillStyle)}}},toDataURL(){return 'data:image/png;base64,YQ=='}}}};
  const pdf={addImage(...args){pdfImages.push(args)}};
  assert.equal(await drawPdfCompanyLogo(pdf,36,14,'data:image/png;base64,YQ=='),96);
  assert.equal(fills[0],'#0f172a');
  assert.deepEqual(draws[1].slice(1),[12,31,360,90]);
  assert.deepEqual(pdfImages[0].slice(1),['PNG',36,14,96,38]);
  brightness=0;
  assert.equal(await drawPdfCompanyLogo(pdf,36,14,'data:image/webp;base64,YQ=='),96);
  assert.equal(fills[1],'#ffffff');
  assert.equal(await drawPdfCompanyLogo(pdf,36,14,'https://example.com/logo.png'),0);
  assert.equal(await drawPdfCompanyLogo(pdf,36,14,null),0);
  assert.equal(pdfImages.length,2);
 }finally{globalThis.Image=oldImage;globalThis.document=oldDocument}
});

test('PDF company headers stay within the available width',async()=>{
 const {drawPdfHeaderText}=await loadPdfBrand();
 let output='';const pdf={getTextWidth:text=>text.length,text:text=>{output=text}};
 drawPdfHeaderText(pdf,'A very long company name',10,20,12);
 assert.ok(output.length<=12);
 assert.ok(output.endsWith('...'));
 drawPdfHeaderText(pdf,'Short',10,20,12);
 assert.equal(output,'Short');
});

test('document logo contrast distinguishes light and dark artwork on transparency',async()=>{
 const source=await readFile(new URL('../src/lib/logoContrast.ts',import.meta.url),'utf8');
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
 const {needsDarkLogoBackground}=await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
 const light=new Uint8ClampedArray([...Array(20).fill([255,255,255,255]).flat(),...Array(50).fill([0,0,0,0]).flat()]);
 const dark=new Uint8ClampedArray([...Array(20).fill([20,20,20,255]).flat(),...Array(50).fill([0,0,0,0]).flat()]);
 assert.equal(needsDarkLogoBackground(light),true);
 assert.equal(needsDarkLogoBackground(dark),false);
});
