// Number formatting follows the user's preference: Indian (1,23,456) or international (123,456).
let locale='en-IN';
export const setNumberFormat=(f?:string)=>{locale=f==='international'?'en-US':'en-IN'};
export const num=(n:number)=>new Intl.NumberFormat(locale).format(n);
