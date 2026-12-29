require('dotenv').config();

const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

const DATA_FILE = process.env.VERCEL
  ? '/tmp/orders.json'
  : path.join(__dirname, 'orders.json');

function getOrders() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch {
    return [];
  }
}

function saveOrders(orders) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(orders, null, 2));
}

function clean(value, max = 500) {
  return String(value || '').trim().slice(0, max);
}

app.use(express.json({ limit: '30kb' }));

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

/* CREATE ORDER (UPI QR PAYMENT) */

app.post('/api/create-order', (req, res) => {
  try {
    const customer = {
      fullName: clean(req.body.fullName, 80),
      mobile: clean(req.body.mobile, 10),
      email: clean(req.body.email, 120),
      businessType: clean(req.body.businessType, 60),
      businessName: clean(req.body.businessName, 120),
      city: clean(req.body.city, 80),
      address: clean(req.body.address, 500),
      licence: clean(req.body.licence, 80),
      websiteName: clean(req.body.websiteName, 80),
      requirements: clean(req.body.requirements, 1000)
    };

    if (
      !customer.fullName ||
      !/^[0-9]{10}$/.test(customer.mobile) ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email) ||
      !customer.businessType ||
      !customer.businessName ||
      !customer.city ||
      !customer.address
    ) {
      return res.status(400).json({
        error: 'Please enter valid customer details.'
      });
    }

    const reference =
      'MC-' + Date.now().toString(36).toUpperCase();

    const orders = getOrders();

    orders.push({
      reference,
      customer,
      amount: 399,
      paymentMethod: 'UPI QR',
      upiNumber: '7307118734',
      paymentStatus: 'pending',
      createdAt: new Date().toISOString()
    });

    saveOrders(orders);

    res.json({ reference, amount: 399 });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      error: 'Could not save your order. Please try again.'
    });
  }
});

/* CONFIRM PAYMENT (CUSTOMER ENTERS UTR) */

app.post('/api/confirm-payment', (req, res) => {
  try {
    const reference = clean(req.body.reference, 100);
    const utr = clean(req.body.utr, 40);

    if (!reference || !utr) {
      return res.status(400).json({
        error: 'Missing payment information.'
      });
    }

    const orders = getOrders();
    const order = orders.find(item => item.reference === reference);

    if (!order) {
      return res.status(404).json({ error: 'Order not found.' });
    }

    order.utr = utr;
    order.paymentStatus = 'utr_submitted';
    order.paymentSubmittedAt = new Date().toISOString();
    saveOrders(orders);

    res.json({
      received: true,
      message: 'Payment details received.'
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      error: 'Could not save payment details.'
    });
  }
});

app.listen(PORT, () => {
  console.log(`Med Connect running on http://localhost:${PORT}`);
});
