import { creditBill, paise } from './creditPayments.js';

// Imported credits remain ledger entries, including advances with no matching bill.
// Apply them virtually so historical sales and invoice payment records stay intact.
export function creditAccounts(customers:any[],invoices:any[],payments:any[],entries:any[]){
  return customers.map(customer=>{
    const original=invoices.filter(b=>b.customer_id===customer.id&&creditBill(b));
    const ledger=entries.filter(e=>e.customer_id===customer.id);
    const debits=ledger.filter(e=>e.direction==='debit');
    const credits=ledger.filter(e=>e.direction==='credit');
    const bills=[...original.map(b=>({...b,original_remaining_amount:b.remaining_amount})),...debits.map(e=>({id:'khata:'+e.id,customer_id:customer.id,number:'KB-'+e.id.slice(0,8),sale_type:'credit',issue_date:e.date,total:e.amount,paid_amount:0,remaining_amount:e.amount,khata_entry_id:e.id,notes:e.details,imported_ledger:true}))];
    let credit=credits.reduce((n,e)=>n+paise(e.amount),0);
    const totalCredit=credit;
    bills.sort((a,b)=>String(a.issue_date||a.created_at||'').localeCompare(String(b.issue_date||b.created_at||''))||String(a.id).localeCompare(String(b.id)));
    for(const bill of bills){const used=Math.min(Math.max(0,paise(bill.remaining_amount)),credit);credit-=used;bill.remaining_amount=(paise(bill.remaining_amount)-used)/100;bill.paid_amount=(paise(bill.paid_amount||0)+used)/100;bill.ledger_credit_applied=used/100;}
    const total=original.reduce((n,b)=>n+paise(b.total)-paise(b.returned_total||0),0)+debits.reduce((n,e)=>n+paise(e.amount),0);
    const paid=original.reduce((n,b)=>n+paise(b.paid_amount||0),0)+totalCredit;
    return {...customer,invoices:bills,ledger_entries:ledger,payments:[...payments.filter(p=>bills.some(b=>b.id===p.invoice_id)),...credits.filter(e=>e.source!=='account_payment').map(e=>({id:e.id,payment_date:e.date,mode:'Khatabook import',amount:e.amount,notes:e.details,imported_ledger:true}))],total:total/100,paid:paid/100,balance:(total-paid)/100,advance_credit:credit/100};
  });
}
