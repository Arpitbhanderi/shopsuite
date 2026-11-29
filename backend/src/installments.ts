export function installmentDueDate(start:Date,day:number,index:number):Date {
  const due=(offset:number)=>new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+offset,Math.min(day,new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+offset+1,0)).getUTCDate())));
  return due(index+(due(0)<start?1:0));
}
