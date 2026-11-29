import { initializeDb, collections } from './db/localdb.js';
import { v4 as uuidv4 } from 'uuid';

const seedData = {
  customers: [
    {
      name: 'Asha Patel',
      address: 'Rampur',
      mobile: '9000001001',
      email: '',
    },
    {
      name: 'Ravi Shah',
      address: 'Sundarpur',
      mobile: '9000001002',
      email: '',
    },
    {
      name: 'Kiran Desai',
      address: 'Navagam',
      mobile: '9000001003',
      email: '',
    },
    {
      name: 'Mehul Joshi',
      address: 'Shantinagar',
      mobile: '9000001004',
      email: '',
    },
    {
      name: 'NIRAV MEHTA',
      address: 'SHANTINAGAR',
      mobile: '9000001005',
      email: '',
    },
    {
      name: 'Jay Trivedi',
      address: 'Lakshmipura',
      mobile: '9000001006',
      email: '',
    },
    {
      name: 'Meera Iyer',
      address: 'Krishnanagar',
      mobile: '9000001007',
      email: '',
    },
    {
      name: 'Vikram Rao',
      address: 'Gandhigram',
      mobile: '9000001008',
      email: '',
    },
    {
      name: 'Prakash Nair',
      address: 'Hillview',
      mobile: '9000001009',
      email: '',
    },
    {
      name: 'Kalpesh Verma',
      address: 'Riverside',
      mobile: '9000001010',
      email: '',
    },
    {
      name: 'Harsh Kapoor',
      address: '',
      mobile: '9000001011',
      email: '',
    },
  ],

  emis: [
    {
      customer_name: 'Asha Patel',
      mobile: '9000001001',
      product_name: 'Itek 32\'\' LED SMART TV',
      product_price: 8000,
      file_charge: 1500,
      down_payment: 1000,
      amount: 8500,
      emi_amount: 1420,
      total_emis: 6,
      emi_date: 4,
      emi_start_date: '2026-04-04',
      subscription_status: 'Ongoing',
      payment_statuses: ['Done', 'Done', 'Done', 'Done', 'Remaining', 'Remaining'],
      total_paid: 5680,
      remaining: 2840,
    },
    {
      customer_name: 'Ravi Shah',
      mobile: '9000001002',
      product_name: 'Whirlpool Fridge',
      product_price: 15800,
      file_charge: 2000,
      down_payment: 8000,
      amount: 9800,
      emi_amount: 1635,
      total_emis: 6,
      emi_date: 4,
      emi_start_date: '2026-04-04',
      subscription_status: 'Ongoing',
      payment_statuses: ['Done', 'Done', 'Done', 'Done', 'Remaining', 'Remaining'],
      total_paid: 6540,
      remaining: 3270,
    },
    {
      customer_name: 'Kiran Desai',
      mobile: '9000001003',
      product_name: 'BLP 43\'\' Google TV',
      product_price: 25800,
      file_charge: 2000,
      down_payment: 7800,
      amount: 20000,
      emi_amount: 2500,
      total_emis: 8,
      emi_date: 10,
      emi_start_date: '2026-02-10',
      subscription_status: 'Ongoing',
      payment_statuses: ['Done', 'Done', 'Done', 'Done', 'Done', 'Remaining', 'Remaining', 'Remaining'],
      total_paid: 12500,
      remaining: 7500,
    },
    {
      customer_name: 'Mehul Joshi',
      mobile: '9000001004',
      product_name: 'LG FRIDGE',
      product_price: 16500,
      file_charge: 2000,
      down_payment: 7000,
      amount: 11500,
      emi_amount: 1437,
      total_emis: 8,
      emi_date: 4,
      emi_start_date: '2026-06-04',
      subscription_status: 'Ongoing',
      payment_statuses: ['Done', 'Done', 'Remaining', 'Remaining', 'Remaining', 'Remaining', 'Remaining', 'Remaining'],
      total_paid: 2874,
      remaining: 8622,
    },
    {
      customer_name: 'NIRAV MEHTA',
      mobile: '9000001005',
      product_name: 'Gharkhatanti',
      product_price: 24000,
      file_charge: 2000,
      down_payment: 10000,
      amount: 16000,
      emi_amount: 2000,
      total_emis: 8,
      emi_date: 4,
      emi_start_date: '2026-06-04',
      subscription_status: 'Ongoing',
      payment_statuses: ['Done', 'Remaining', 'Remaining', 'Remaining', 'Remaining', 'Remaining', 'Remaining', 'Remaining'],
      total_paid: 2000,
      remaining: 14000,
    },
    {
      customer_name: 'Jay Trivedi',
      mobile: '9000001006',
      product_name: 'LED TV',
      product_price: 11200,
      file_charge: 2000,
      down_payment: 4000,
      amount: 9200,
      emi_amount: 3067,
      total_emis: 3,
      emi_date: 4,
      emi_start_date: '2026-07-04',
      subscription_status: 'Ongoing',
      payment_statuses: ['Done', 'Remaining', 'Remaining'],
      total_paid: 3067,
      remaining: 6134,
    },
    {
      customer_name: 'Meera Iyer',
      mobile: '9000001007',
      product_name: 'LOAN',
      product_price: 6000,
      file_charge: 2000,
      down_payment: 0,
      amount: 8000,
      emi_amount: 1333,
      total_emis: 6,
      emi_date: 10,
      emi_start_date: '2026-07-10',
      subscription_status: 'Ongoing',
      payment_statuses: ['Remaining', 'Remaining', 'Remaining', 'Remaining', 'Remaining', 'Remaining'],
      total_paid: 0,
      remaining: 7998,
    },
    {
      customer_name: 'Vikram Rao',
      mobile: '9000001008',
      product_name: 'Kelvinator Fridge 188\'\'',
      product_price: 17700,
      file_charge: 2000,
      down_payment: 8000,
      amount: 11700,
      emi_amount: 5850,
      total_emis: 2,
      emi_date: 4,
      emi_start_date: '2026-04-04',
      subscription_status: 'Completed',
      payment_statuses: ['Done', 'Done'],
      total_paid: 11700,
      remaining: 0,
    },
    {
      customer_name: 'Prakash Nair',
      mobile: '9000001009',
      product_name: 'Itek 43\'\' LED SMART TV',
      product_price: 14000,
      file_charge: 0,
      down_payment: 5000,
      amount: 9000,
      emi_amount: 2250,
      total_emis: 4,
      emi_date: 10,
      emi_start_date: '2025-12-10',
      subscription_status: 'Completed',
      payment_statuses: ['Done', 'Done', 'Done', 'Done'],
      total_paid: 9000,
      remaining: 0,
    },
    {
      customer_name: 'Meera Iyer',
      mobile: '9000001007',
      product_name: 'Itek 32\'\' LED SMART TV',
      product_price: 8400,
      file_charge: 2000,
      down_payment: 2000,
      amount: 8400,
      emi_amount: 1680,
      total_emis: 5,
      emi_date: 4,
      emi_start_date: '2026-02-04',
      subscription_status: 'Completed',
      payment_statuses: ['Done', 'Done', 'Done', 'Done', 'Done'],
      total_paid: 8400,
      remaining: 0,
    },
    {
      customer_name: 'Kalpesh Verma',
      mobile: '9000001010',
      product_name: 'Itek 32\'\' LED SMART TV',
      product_price: 8500,
      file_charge: 2000,
      down_payment: 2000,
      amount: 8500,
      emi_amount: 1420,
      total_emis: 6,
      emi_date: 4,
      emi_start_date: '2026-01-04',
      subscription_status: 'Completed',
      payment_statuses: ['Done', 'Done', 'Done', 'Done', 'Done', 'Done'],
      total_paid: 8520,
      remaining: 0,
    },
    {
      customer_name: 'Kalpesh Verma',
      mobile: '9000001010',
      product_name: 'Itek 32\'\' LED SMART TV',
      product_price: 7200,
      file_charge: 2000,
      down_payment: 2000,
      amount: 7200,
      emi_amount: 1200,
      total_emis: 6,
      emi_date: 4,
      emi_start_date: '2026-01-04',
      subscription_status: 'Completed',
      payment_statuses: ['Done', 'Done', 'Done', 'Done', 'Done', 'Done'],
      total_paid: 7200,
      remaining: 0,
    },
    {
      customer_name: 'Harsh Kapoor',
      mobile: '9000001011',
      product_name: 'IFB FRIDGE 197L',
      product_price: 18500,
      file_charge: 1200,
      down_payment: 7000,
      amount: 12700,
      emi_amount: 1587,
      total_emis: 8,
      emi_date: 4,
      emi_start_date: '2025-12-04',
      subscription_status: 'Completed',
      payment_statuses: ['Done', 'Done', 'Done', 'Done', 'Done', 'Done', 'Done', 'Done'],
      total_paid: 12696,
      remaining: 0,
    },
  ],
};

async function seed() {
  try {
    console.log('🌱 Initializing local database...');
    initializeDb();

    console.log('📝 Creating customers...');
    const customerMap = new Map();

    for (const customerData of seedData.customers) {
      const customerId = uuidv4();
      await collections.customers().doc(customerId).set({
        ...customerData,
        created_at: new Date(),
        updated_at: new Date(),
      });
      customerMap.set(customerData.mobile, customerId);
      console.log(`  ✓ ${customerData.name}`);
    }

    console.log('\n📊 Creating EMIs and payments...');

    for (const emiData of seedData.emis) {
      const customerId = customerMap.get(emiData.mobile);
      if (!customerId) {
        console.log(`  ⚠️  Customer not found for mobile: ${emiData.mobile}`);
        continue;
      }

      const emiId = uuidv4();
      const { payment_statuses, total_paid, remaining, ...emiDetails } = emiData;

      // Create EMI record
      await collections.emis().doc(emiId).set({
        id: emiId,
        customer_id: customerId,
        product_id: '',
        ...emiDetails,
        created_at: new Date(),
        updated_at: new Date(),
      });

      // Create payment records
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
      }

      console.log(`  ✓ EMI for ${emiData.customer_name} (${emiData.product_name})`);
    }

    console.log('\n✅ Seed completed successfully!');
    console.log(`\n📊 Summary:`);
    console.log(`   Customers added: ${seedData.customers.length}`);
    console.log(`   EMIs added: ${seedData.emis.length}`);
    console.log(`   Payments added: ${seedData.emis.reduce((sum, emi) => sum + emi.total_emis, 0)}`);
    console.log('\n🎉 Your data is now in Firebase!');
    console.log('Visit http://localhost:3000 to see your dashboard');

    process.exit(0);
  } catch (error) {
    console.error('❌ Seed failed:', error);
    process.exit(1);
  }
}

seed();
