export type Deposit={period:string;bsr:string;date:string;serial:string;amount:string}
export type Filing={companyId:string;monthly:{period:string;tds:number}[];blockers:string[]}
export function validTan(value:string):boolean
export function cin(row:Deposit):string
export function validateDeposit(row:Deposit,months:string[],today:string):void
export function registerCsv(company:string,tan:string,rows:Deposit[]):string
export function importRegister(text:string,company:string,tan:string,months:string[],today:string,existing:Deposit[]):Deposit[]
export function reconcile(filing:Filing,tan:string,rows:Deposit[],today:string):{totals:{period:string;tds:number;paid:number;delta:number}[];issues:string[]}
