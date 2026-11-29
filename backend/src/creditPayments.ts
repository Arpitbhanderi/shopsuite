// Shared by the account payment preview and the server. Allocate in integer paise.
export const creditBill=(bill:any)=>!bill.deleted_at&&!bill.emi_id&&!bill.installment_plan_id&&!bill.returned_at&&!['bajaj','installment'].includes(bill.sale_type)&&(bill.sale_type==='credit'||String(bill.number||'').startsWith('CDS-')||!bill.sale_type&&Number(bill.remaining_amount)>0);
export const paise=(value:any)=>Math.round(Number(value)*100);
export function allocateCreditPayment(invoices:any[],amount:number,order='oldest'){
  let left=paise(amount);
  const date=(b:any)=>String(b.issue_date||b.created_at||'').slice(0,10);
  const bills=invoices.filter(b=>creditBill(b)&&paise(b.remaining_amount)>0).sort((a,b)=>{
    if(order==='due'){const delta=String(a.due_date||'9999').localeCompare(String(b.due_date||'9999'));if(delta)return delta;}
    return date(a).localeCompare(date(b))||String(a.id).localeCompare(String(b.id));
  });
  return bills.flatMap(b=>{const balance=paise(b.remaining_amount),applied=Math.min(Math.max(left,0),balance);left-=applied;return applied>0?[{invoice_id:b.id,number:b.number,remaining_before:balance/100,amount:applied/100,remaining_after:(balance-applied)/100}]:[];});
}
