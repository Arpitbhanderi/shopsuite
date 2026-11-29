import { defaultBusiness } from './shop.js';
import { Router, Request, Response } from 'express';
import { collections, toJsDate, getAllDocs } from '../db/localdb.js';

const router = Router();

// Dashboard statistics
router.get('/dashboard-stats', async (_req: Request, res: Response) => {
  try {
    const customersSnapshot = await collections.customers().get();
    const emisSnapshot = await collections.emis()
      .where('subscription_status', '==', 'Ongoing')
      .get();

    const paymentsSnapshot = await collections.payments().get();
    let totalCollected = 0;
    let pendingAmount = 0;
    let defaultersCount = 0;
    const now = new Date();
    const ninetyDaysAgo = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);

    paymentsSnapshot.docs.forEach((doc) => {
      const payment = doc.data();
      if (payment.status === 'Done') {
        totalCollected += payment.amount || 0;
      } else {
        pendingAmount += payment.amount || 0;
        const paymentDate = toJsDate(payment.payment_date);
        if (paymentDate < ninetyDaysAgo) {
          defaultersCount++;
        }
      }
    });

    const completedEmisSnapshot = await collections.emis()
      .where('subscription_status', '==', 'Completed')
      .get();
    const totalEmis = emisSnapshot.size + completedEmisSnapshot.size;
    const completionRate = totalEmis > 0
      ? Math.round((completedEmisSnapshot.size / totalEmis) * 100)
      : 0;

    res.json({
      total_customers: customersSnapshot.size,
      active_emis: emisSnapshot.size,
      total_collected: totalCollected,
      pending_amount: pendingAmount,
      defaulters_count: defaultersCount,
      completion_rate: completionRate,
    });
  } catch (error) {
    console.error('Error fetching dashboard stats:', error);
    res.status(500).json({ error: 'Failed to fetch dashboard stats' });
  }
});

// Collection summary
router.get('/collection-summary', async (_req: Request, res: Response) => {
  try {
    const paymentsSnapshot = await collections.payments()
      .where('status', '==', 'Done')
      .get();

    const monthlyData: { [key: string]: number } = {};

    paymentsSnapshot.docs.forEach((doc) => {
      const payment = doc.data();
      const paymentDate = toJsDate(payment.payment_date);
      if (isNaN(paymentDate.getTime())) return;
      const monthKey = paymentDate.toISOString().slice(0, 7); // YYYY-MM

      monthlyData[monthKey] = (monthlyData[monthKey] || 0) + (payment.amount || 0);
    });

    const result = Object.entries(monthlyData)
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, 12)
      .map(([month, total]) => ({ month, total }));

    res.json(result);
  } catch (error) {
    console.error('Error fetching collection summary:', error);
    res.status(500).json({ error: 'Failed to fetch collection summary' });
  }
});

// Due payments
router.get('/due-payments', async (_req: Request, res: Response) => {
  try {
    const paymentsSnapshot = await collections.payments()
      .where('status', '==', 'Remaining')
      .get();

    const duePays = [];
    for (const payDoc of paymentsSnapshot.docs) {
      const payment = payDoc.data();
      const emiDoc = await collections.emis().doc(payment.emi_id).get();
      const emi = emiDoc.data();

      if (emi) {
        const customerDoc = await collections.customers().doc(emi.customer_id).get();
        const customer = customerDoc.data();

        if (customer) {
          duePays.push({
            name: customer.name,
            mobile: customer.mobile,
            amount: payment.amount,
            payment_date: payment.payment_date,
            subscription_status: emi.subscription_status,
          });
        }
      }
    }

    res.json(duePays);
  } catch (error) {
    console.error('Error fetching due payments:', error);
    res.status(500).json({ error: 'Failed to fetch due payments' });
  }
});

// Defaulters report
router.get('/defaulters', async (_req: Request, res: Response) => {
  try {
    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

    const customersSnapshot = await collections.customers().get();
    const defaulters: any[] = [];

    for (const customerDoc of customersSnapshot.docs) {
      const customer = customerDoc.data();
      const emisSnapshot = await collections.emis()
        .where('customer_id', '==', customerDoc.id)
        .get();

      for (const emiDoc of emisSnapshot.docs) {
        const paymentsSnapshot = await collections.payments()
          .where('emi_id', '==', emiDoc.id)
          .where('status', '==', 'Remaining')
          .get();

        let totalOutstanding = 0;
        let maxOverdueDate = new Date();

        paymentsSnapshot.docs.forEach((payDoc) => {
          const payment = payDoc.data();
          totalOutstanding += payment.amount || 0;
          const paymentDate = toJsDate(payment.payment_date);
          if (!isNaN(paymentDate.getTime()) && paymentDate < maxOverdueDate) {
            maxOverdueDate = paymentDate;
          }
        });

        if (totalOutstanding > 0 && maxOverdueDate < thirtyDaysAgo) {
          const daysOverdue = Math.floor((now.getTime() - maxOverdueDate.getTime()) / (1000 * 60 * 60 * 24));
          defaulters.push({
            name: customer.name,
            mobile: customer.mobile,
            outstanding: totalOutstanding,
            days_overdue: daysOverdue,
          });
        }
      }
    }

    res.json(defaulters.sort((a, b) => b.days_overdue - a.days_overdue));
  } catch (error) {
    console.error('Error fetching defaulters:', error);
    res.status(500).json({ error: 'Failed to fetch defaulters' });
  }
});

// Export to CSV
router.get('/export', async (req: Request, res: Response) => {
  try {
    const type = String(req.query.type || '');
    const names: Record<string,string> = {customers:'customers',emis:'emis',payments:'payments',invoices:'invoices',estimates:'estimates',purchases:'purchases',returns:'sales_returns'};
    if(!names[type])return res.status(400).json({error:'Choose a supported export type'});
    const [records, customers, emis, products, settings] = await Promise.all([getAllDocs<any>(names[type]),getAllDocs<any>('customers'),getAllDocs<any>('emis'),getAllDocs<any>('products'),getAllDocs<any>('shop_settings')]);
    const business = {...defaultBusiness,...settings.find(s=>s.id==='business')};
    const from=String(req.query.from || ''),to=String(req.query.to || '');
    const filtered=records.filter(record=>!record.deleted_at && !(type==='invoices' && record.emi_id)).filter(record=>{
      if(!from&&!to)return true;
      const value=type==='emis'?record.emi_start_date:type==='customers'?record.created_at:record.issue_date || record.date || record.payment_date;
      const parsed=toJsDate(value);
      if(!Number.isFinite(parsed.getTime()))return false;
      const date=parsed.toISOString().slice(0,10);
      return (!from || date>=from)&&(!to || date<=to);
    });
    const data:any[]=[];
    for(const record of filtered){
      const emi=emis.find(e=>e.id===record.emi_id);
      const customer=customers.find(c=>c.id===(record.customer_id || emi?.customer_id));
      const customerData={customer_id:customer?.id || record.customer_id || '',customer_name:record.customer_name || customer?.name || emi?.customer_name || '',customer_mobile:record.customer_mobile || customer?.mobile || '',customer_address:record.customer_address || customer?.address || '',customer_city:record.customer_city || customer?.city || emi?.city || '',customer_pin_code:record.customer_pin_code || customer?.pin_code || '',customer_gstin:record.customer_gstin || customer?.gstin || ''};
      if(['invoices','estimates','purchases','returns'].includes(type)){
        for(const [index,line] of (record.original_lines?.length ? record.original_lines : record.lines?.length ? record.lines : [{}]).entries()){
          const product=products.find(p=>p.id===line.product_id);
          const tax=Number(line.tax_amount ?? (type==='returns' && !record.lines?.length ? record.tax_amount || 0 : 0));
          const itemTotal=Number(line.line_total ?? line.amount ?? (type==='purchases'?Number(line.quantity || 0)*Number(line.cost_price || 0):type==='returns'?record.amount || 0:0));
          const cgst=Math.round(tax*50)/100;
          data.push({record_type:type,sale_type:record.sale_type || '',finance_reference:record.finance_reference || '',installment_plan_id:record.installment_plan_id || '',id:record.id,number:record.number || record.reference || '',date:record.issue_date || record.date || '',business_name:business.name || '',business_gstin:business.gstin || '',business_address:business.address_en || business.address || '',...customerData,supplier:record.supplier || '',supplier_gstin:record.supplier_gstin || '',gst_type:record.gst_type || 'unspecified',item_number:index+1,item_details:line.details || '',warranty_months:line.warranty_months || 0,product_id:line.product_id || '',description:line.description || product?.name || '',barcode:line.product_number || product?.sku || '',hsn_code:line.hsn_code || product?.hsn_code || '',model_number:line.model_number || '',serial_number:line.serial_number || '',quantity:line.quantity,unit:line.unit ?? product?.unit ?? '',rate:line.rate ?? line.cost_price ?? '',price_includes_gst:!!line.price_includes_gst,item_discount:line.discount || 0,item_bill_discount:line.bill_discount || 0,taxable_amount:line.taxable_amount ?? (itemTotal-tax),gst_rate:line.gst_rate || 0,gst_amount:tax,cgst:record.gst_type==='cgst_sgst'?cgst:'',sgst:record.gst_type==='cgst_sgst'?Math.round((tax-cgst)*100)/100:'',igst:record.gst_type==='igst'?tax:'',item_total:itemTotal,document_subtotal:record.subtotal ?? '',document_discount:record.discount || 0,document_gst:record.tax_total ?? record.tax_amount ?? 0,document_total:record.total ?? record.amount ?? 0,received:record.paid_amount ?? '',balance:record.remaining_amount ?? '',due_date:record.due_date || '',status:record.returned_at?'Returned':record.status || '',return_credit:record.returned_total || 0,returned_gst:record.returned_tax || 0,original_invoice:record.invoice_number || '',refund_amount:record.refund_amount || 0,exchange_credit:record.exchange_credit || 0,notes:record.notes || record.reason || ''});
        }
      }else data.push({...record,...customerData,city:customer?.city || customer?.address || record.city || '',product_name:record.product_name || emi?.product_name || '',subscription_id:record.subscription_id || emi?.subscription_id || '',plan_id:record.plan_id || emi?.plan_id || ''});
    }
    const csv=convertToCSV(data);
    res.header('Content-Type','text/csv;charset=utf-8');res.header('Content-Disposition',`attachment; filename="${type}-export.csv"`);res.send('\uFEFF'+csv);
  }catch(error){console.error('Error exporting data:',error);res.status(500).json({error:'Failed to export data'});}
});

function convertToCSV(data:any[]):string{
  if(!data.length)return '';
  const keys=[...new Set(data.flatMap(row=>Object.keys(row)))];
  const cell=(value:any)=>{const date=toJsDate(value);let text=value===null||value===undefined?'':value instanceof Date||value?._seconds!==undefined?date?.toISOString() || '':typeof value==='object'?JSON.stringify(value):String(value);if(/^[=+@-]/.test(text)&&typeof value==='string')text="'"+text;return '"'+text.replace(/"/g,'""')+'"';};
  return [keys.map(cell).join(','),...data.map(row=>keys.map(key=>cell(row[key])).join(','))].join('\r\n');
}

export default router;
