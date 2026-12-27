
require('dotenv').config();

const express = require('express');
const Razorpay = require('razorpay');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

const DATA_FILE = process.env.VERCEL
  ? '/tmp/orders.json'
  : path.join(__dirname, 'orders.json');

const razorpay =
  process.env.RAZORPAY_KEY_ID &&
  process.env.RAZORPAY_KEY_SECRET
    ? new Razorpay({
        key_id: process.env.RAZORPAY_KEY_ID,
        key_secret: process.env.RAZORPAY_KEY_SECRET
      })
    : null;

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

function validSignature(expected, received) {
  if (
    typeof expected !== 'string' ||
    typeof received !== 'string' ||
    !/^[a-f0-9]{64}$/i.test(received)
  ) return false;

  return crypto.timingSafeEqual(
    Buffer.from(expected, 'hex'),
    Buffer.from(received, 'hex')
  );
}

/* WEBHOOK */

app.post(
  '/api/razorpay-webhook',
  express.raw({ type: 'application/json' }),
  (req, res) => {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    const received = req.headers['x-razorpay-signature'];

    if (!secret || !received) {
      return res.status(400).send('Webhook not configured');
    }

    const expected = crypto
      .createHmac('sha256', secret)
      .update(req.body)
      .digest('hex');

    if (!validSignature(expected, received)) {
      return res.status(400).send('Invalid signature');
    }

    let event;

    try {
      event = JSON.parse(req.body.toString());
    } catch {
      return res.status(400).send('Invalid JSON');
    }

    const entity = event.payload?.subscription?.entity;

    if (entity?.id) {
      const orders = getOrders();
      const order = orders.find(
        item => item.subscriptionId === entity.id
      );

      if (order) {
        order.subscriptionStatus = entity.status;
        order.lastWebhookEvent = event.event;
        order.updatedAt = new Date().toISOString();
        saveOrders(orders);
      }
    }

    res.json({ received: true });
  }
);

app.use(express.json({ limit: '30kb' }));
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

/* CREATE SUBSCRIPTION */

app.post('/api/create-subscription', async (req, res) => {
  try {
    if (
      !razorpay ||
      !process.env.RAZORPAY_PLAN_ID
    ) {
      return res.status(503).json({
        error: 'Razorpay payment setup is incomplete.'
      });
    }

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

    const totalCount = Number(
      process.env.RAZORPAY_TOTAL_COUNT || 120
    );

    if (!Number.isInteger(totalCount) || totalCount < 1) {
      return res.status(400).json({
        error: 'Invalid billing cycle configuration.'
      });
    }

    const reference =
      'MC-' + Date.now().toString(36).toUpperCase();

    const subscription = await razorpay.subscriptions.create({
      plan_id: process.env.RAZORPAY_PLAN_ID,
      total_count: totalCount,
      quantity: 1,
      customer_notify: 1,
      notes: {
        reference,
        business_name: customer.businessName,
        business_type: customer.businessType
      }
    });

    const orders = getOrders();

    orders.push({
      reference,
      customer,
      subscriptionId: subscription.id,
      paymentVerified: false,
      subscriptionStatus: subscription.status || 'created',
      createdAt: new Date().toISOString()
    });

    saveOrders(orders);

    res.json({
      keyId: process.env.RAZORPAY_KEY_ID,
      subscriptionId: subscription.id,
      reference
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      error: 'Could not create subscription. Please try again.'
    });
  }
});

/* VERIFY PAYMENT */

app.post('/api/verify-subscription', (req, res) => {
  try {
    const subscriptionId = clean(req.body.subscriptionId, 100);
    const paymentId = clean(req.body.paymentId, 100);
    const signature = clean(req.body.signature, 200);

    if (!subscriptionId || !paymentId || !signature) {
      return res.status(400).json({
        error: 'Missing payment information.'
      });
    }

    const orders = getOrders();

    const order = orders.find(
      item => item.subscriptionId === subscriptionId
    );

    if (!order) {
      return res.status(404).json({
        error: 'Subscription not found.'
      });
    }

    const expected = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(paymentId + '|' + subscriptionId)
      .digest('hex');

    if (!validSignature(expected, signature)) {
      return res.status(400).json({
        error: 'Payment verification failed.'
      });
    }

    order.paymentId = paymentId;
    order.paymentVerified = true;
    order.verificationReceivedAt = new Date().toISOString();

    saveOrders(orders);

    res.json({
      verified: true,
      message: 'Payment signature verified.'
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      error: 'Payment verification error.'
    });
  }
});

app.listen(PORT, () => {
  console.log(`Med Connect running on http://localhost:${PORT}`);
});
