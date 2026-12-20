// Transparent light artwork needs a dark surface in previews and PDF headers.
export function needsDarkLogoBackground(pixels:Uint8ClampedArray):boolean{
 let light=0,dark=0;
 for(let i=0;i<pixels.length;i+=4){
  if(pixels[i+3]<32)continue;
  const luminance=.2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2];
  if(luminance>190)light++;else if(luminance<90)dark++;
 }
 return light>10&&light>dark*2;
}
