import { Router, Request, Response } from 'express';
import { collections } from '../db/localdb.js';
import { v4 as uuidv4 } from 'uuid';

const router = Router();

const seedData = {
  customers: [
    { name: 'Asha Patel', address: 'Rampur', mobile: '9000001001' },
    { name: 'Ravi Shah', address: 'Sundarpur', mobile: '9000001002' },
    { name: 'Kiran Desai', address: 'Navagam', mobile: '9000001003' },
    { name: 'Mehul Joshi', address: 'Shantinagar', mobile: '9000001004' },
    { name: 'NIRAV MEHTA', address: 'SHANTINAGAR', mobile: '9000001005' },
    { name: 'Jay Trivedi', address: 'Lakshmipura', mobile: '9000001006' },
    { name: 'Meera Iyer', address: 'Krishnanagar', mobile: '9000001007' },
    { name: 'Vikram Rao', address: 'Gandhigram', mobile: '9000001008' },
    { name: 'Prakash Nair', address: 'Hillview', mobile: '9000001009' },
    { name: 'Kalpesh Verma', address: 'Riverside', mobile: '9000001010' },
    { name: 'Harsh Kapoor', address: '', mobile: '9000001011' },
  ],

  emis: [
    {
      customer_name: 'Asha Patel', mobile: '9000001001', product_name: 'Itek 32\'\' LED SMART TV',
      product_price: 8000, file_charge: 1500, down_payment: 1000, amount: 8500, emi_amount: 1420, total_emis: 6,
      emi_start_date: '2026-04-04', subscription_status: 'Ongoing',
      payment_statuses: ['Done', 'Done', 'Done', 'Done', 'Remaining', 'Remaining'],
    },
    {
      customer_name: 'Ravi Shah', mobile: '9000001002', product_name: 'Whirlpool Fridge',
      product_price: 15800, file_charge: 2000, down_payment: 8000, amount: 9800, emi_amount: 1635, total_emis: 6,
      emi_start_date: '2026-04-04', subscription_status: 'Ongoing',
      payment_statuses: ['Done', 'Done', 'Done', 'Done', 'Remaining', 'Remaining'],
    },
    {
      customer_name: 'Kiran Desai', mobile: '9000001003', product_name: 'BLP 43\'\' Google TV',
      product_price: 25800, file_charge: 2000, down_payment: 7800, amount: 20000, emi_amount: 2500, total_emis: 8,
      emi_start_date: '2026-02-10', subscription_status: 'Ongoing',
      payment_statuses: ['Done', 'Done', 'Done', 'Done', 'Done', 'Remaining', 'Remaining', 'Remaining'],
    },
    {
      customer_name: 'Mehul Joshi', mobile: '9000001004', product_name: 'LG FRIDGE',
      product_price: 16500, file_charge: 2000, down_payment: 7000, amount: 11500, emi_amount: 1437, total_emis: 8,
      emi_start_date: '2026-06-04', subscription_status: 'Ongoing',
      payment_statuses: ['Done', 'Done', 'Remaining', 'Remaining', 'Remaining', 'Remaining', 'Remaining', 'Remaining'],
    },
    {
      customer_name: 'NIRAV MEHTA', mobile: '9000001005', product_name: 'Gharkhatanti',
      product_price: 24000, file_charge: 2000, down_payment: 10000, amount: 16000, emi_amount: 2000, total_emis: 8,
      emi_start_date: '2026-06-04', subscription_status: 'Ongoing',
      payment_statuses: ['Done', 'Remaining', 'Remaining', 'Remaining', 'Remaining', 'Remaining', 'Remaining', 'Remaining'],
    },
    {
      customer_name: 'Jay Trivedi', mobile: '9000001006', product_name: 'LED TV',
      product_price: 11200, file_charge: 2000, down_payment: 4000, amount: 9200, emi_amount: 3067, total_emis: 3,
      emi_start_date: '2026-07-04', subscription_status: 'Ongoing',
      payment_statuses: ['Done', 'Remaining', 'Remaining'],
    },
    {
      customer_name: 'Meera Iyer', mobile: '9000001007', product_name: 'LOAN',
      product_price: 6000, file_charge: 2000, down_payment: 0, amount: 8000, emi_amount: 1333, total_emis: 6,
      emi_start_date: '2026-07-10', subscription_status: 'Ongoing',
      payment_statuses: ['Remaining', 'Remaining', 'Remaining', 'Remaining', 'Remaining', 'Remaining'],
    },
    {
      customer_name: 'Vikram Rao', mobile: '9000001008', product_name: 'Kelvinator Fridge 188\'\'',
      product_price: 17700, file_charge: 2000, down_payment: 8000, amount: 11700, emi_amount: 5850, total_emis: 2,
      emi_start_date: '2026-04-04', subscription_status: 'Completed',
      payment_statuses: ['Done', 'Done'],
    },
    {
      customer_name: 'Prakash Nair', mobile: '9000001009', product_name: 'Itek 43\'\' LED SMART TV',
      product_price: 14000, file_charge: 0, down_payment: 5000, amount: 9000, emi_amount: 2250, total_emis: 4,
      emi_start_date: '2025-12-10', subscription_status: 'Completed',
      payment_statuses: ['Done', 'Done', 'Done', 'Done'],
    },
    {
      customer_name: 'Meera Iyer', mobile: '9000001007', product_name: 'Itek 32\'\' LED SMART TV',
      product_price: 8400, file_charge: 2000, down_payment: 2000, amount: 8400, emi_amount: 1680, total_emis: 5,
      emi_start_date: '2026-02-04', subscription_status: 'Completed',
      payment_statuses: ['Done', 'Done', 'Done', 'Done', 'Done'],
    },
    {
      customer_name: 'Kalpesh Verma', mobile: '9000001010', product_name: 'Itek 32\'\' LED SMART TV',
      product_price: 8500, file_charge: 2000, down_payment: 2000, amount: 8500, emi_amount: 1420, total_emis: 6,
      emi_start_date: '2026-01-04', subscription_status: 'Completed',
      payment_statuses: ['Done', 'Done', 'Done', 'Done', 'Done', 'Done'],
    },
    {
      customer_name: 'Kalpesh Verma', mobile: '9000001010', product_name: 'Itek 32\'\' LED SMART TV',
      product_price: 7200, file_charge: 2000, down_payment: 2000, amount: 7200, emi_amount: 1200, total_emis: 6,
      emi_start_date: '2026-01-04', subscription_status: 'Completed',
      payment_statuses: ['Done', 'Done', 'Done', 'Done', 'Done', 'Done'],
    },
    {
      customer_name: 'Harsh Kapoor', mobile: '9000001011', product_name: 'IFB FRIDGE 197L',
      product_price: 18500, file_charge: 1200, down_payment: 7000, amount: 12700, emi_amount: 1587, total_emis: 8,
      emi_start_date: '2025-12-04', subscription_status: 'Completed',
      payment_statuses: ['Done', 'Done', 'Done', 'Done', 'Done', 'Done', 'Done', 'Done'],
    },
  ],
};

router.post('/add-all-data', async (_req: Request, res: Response) => {
  try {
    console.log('🌱 Starting to add all data...');

    const customerMap = new Map();

    // Add customers
    for (const customerData of seedData.customers) {
      const customerId = uuidv4();
      await collections.customers().doc(customerId).set({
        id: customerId,
        ...customerData,
        email: '',
        created_at: new Date(),
        updated_at: new Date(),
      });
      customerMap.set(customerData.mobile, customerId);
      console.log(`✓ Customer: ${customerData.name}`);
    }

    // Add EMIs and Payments
    let paymentCount = 0;
    for (const emiData of seedData.emis) {
      const customerId = customerMap.get(emiData.mobile);
      if (!customerId) continue;

      const emiId = uuidv4();
      const { payment_statuses, ...emiDetails } = emiData;

      // Add EMI
      await collections.emis().doc(emiId).set({
        id: emiId,
        customer_id: customerId,
        product_id: '',
        ...emiDetails,
        created_at: new Date(),
        updated_at: new Date(),
      });

      // Add Payments
      for (let i = 0; i < payment_statuses.length; i++) {
        const paymentId = uuidv4();
        const paymentDate = new Date(emiData.emi_start_date);
        paymentDate.setMonth(paymentDate.getMonth() + i);

        await collections.payments().doc(paymentId).set({
          id: paymentId,
          emi_id: emiId,
          payment_number: i + 1,
          amount: emiData.emi_amount,
          payment_date: paymentDate,
          status: payment_statuses[i],
          mode: '',
          reference_id: '',
          created_at: new Date(),
          updated_at: new Date(),
        });
        paymentCount++;
      }

      console.log(`✓ EMI: ${emiData.customer_name} - ${emiData.product_name}`);
    }

    res.json({
      success: true,
      message: '✅ All data added successfully!',
      summary: {
        customers_added: seedData.customers.length,
        emis_added: seedData.emis.length,
        payments_added: paymentCount,
      },
    });
  } catch (error) {
    console.error('❌ Error adding data:', error);
    res.status(500).json({ error: 'Failed to add data', details: error });
  }
});

export default router;
