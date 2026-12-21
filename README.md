# Book Auto Clean

Professional auto detailing booking platform for bookautoclean.com

## Project Overview

Book Auto Clean is a comprehensive booking platform for auto detailing services, featuring:
- Nationwide detailer directory searched by zip code (detailers join free)
- Automated booking system
- Free customer accounts (saved detailer, updates, rewards)
- Admin calendar management
- Payments through Stripe Connect, with a small commission per booking

## Current Status

**Phase 1: Basic Website (In Progress)**
- ✅ Homepage with zip search, rebranded to the Book Auto Clean identity
- ✅ Radius-based zip search API
- 🔄 Deployment setup in progress
- ⏳ DNS configuration pending

## Deployment Instructions

### Option 1: GitHub Pages (Recommended for now)
1. Go to repository Settings > Pages
2. Select branch: `claude/auto-detailing-website-LOtT1`
3. Select folder: `/ (root)`
4. Save

### Option 2: Custom Hosting
- The site is ready to deploy to any static hosting provider
- Simply upload all files from this repository

## DNS Configuration for bookautoclean.com

To point your Microsoft 365 domain to this site:

1. **For GitHub Pages:**
   - Create a `CNAME` file in the root directory with content: `bookautoclean.com`
   - In your Microsoft 365 admin center, add DNS records:
     - Type: CNAME
     - Host: www
     - Points to: `[your-github-username].github.io`
     - Type: A (for apex domain)
     - Host: @
     - Points to GitHub IPs:
       - 185.199.108.153
       - 185.199.109.153
       - 185.199.110.153
       - 185.199.111.153

2. **For custom hosting:**
   - Update A records to point to your hosting provider's IP
   - Update CNAME for www subdomain

## Next Steps

1. ✅ Create basic homepage
2. Deploy to GitHub Pages
3. Configure DNS
4. Build booking system
5. Add database integration
6. Implement user authentication
7. Create admin dashboard
8. Add payment processing

## Tech Stack (Planned)

- Frontend: HTML, CSS, JavaScript
- Backend: Node.js (planned)
- Database: MongoDB (planned)
- Hosting: GitHub Pages → Custom hosting
- Payments: Stripe Connect

## Detailer features (accounts, website builder, billing, customers, email)

Pages: `login.html`, `dashboard.html` (detailers), `account.html` (car owners), `admin.html` (site owner).

**Money.** Book Auto Clean charges detailers through Stripe Checkout: a monthly listing (`LISTING_PRICE_CENTS`, default 300) and a one-time website fee that depends on the template: Essential `BUILDER_PRICE_ESSENTIAL_CENTS` (2000), Pro `BUILDER_PRICE_PRO_CENTS` (2700), Luxury `BUILDER_PRICE_LUXURY_CENTS` (3000). Upgrading to a higher template later charges only the difference. Card numbers never touch this server. Customers pay detailers directly (Cash App, Venmo, PayPal and others); the site only shows links and usernames and never processes those payments.

**Stripe setup.** Set `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. Create a webhook endpoint at `<server>/api/billing/webhook` for `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated` and `customer.subscription.deleted`. In the Stripe Dashboard turn on customer emails for successful payments and for invoices, so detailers get receipts.

**Email.** Set `RESEND_API_KEY`, `MAIL_FROM_ADDRESS` (an address on a domain verified in Resend) and `PUBLIC_API_URL` (this server's public address; used in tracked and unsubscribe links).

**Who sees what.** Each detailer only sees their own customers. The owner sees all of them in `admin.html`. Make yourself owner with `node scripts/make-admin.js you@example.com`. Use the admin page to approve listings and to give a free listing (comp), for example to Detail Cartel.

**Required server settings:** `MONGODB_URI`, `JWT_SECRET` (32+ random characters), `SITE_URL`, `PUBLIC_API_URL`, `SITES_BASE_URL`, `NODE_ENV=production`. Then set `window.BAC_API_BASE` in `assets/js/config.js` to the server address.

**Pause, cancel, update card.** Each month is charged at the start of the month. Detailers manage this in the dashboard (Billing tab): pausing (1 to `MAX_PAUSE_MONTHS`, default 3) and cancelling take effect when the month already paid for ends, with no refunds, and a paused listing is hidden and not charged until the resume date. Cancelling while paused ends the subscription at once. Ending a pause early charges a full month today. The card, email and receipts page is Stripe's customer portal, set up in code with cancel and plan changes turned off, so these rules always apply.


## Email sending and restarts

Every email blast writes a recipient list first. Sending works through that list in batches of 100, holds a short lease so only one server sends a given blast, and uses an idempotency key with Resend so a retry after a crash never double-sends. If the server restarts mid-send, a sweep every 60 seconds picks it back up where it stopped. Addresses are tried up to 3 times before being marked failed, and anyone who unsubscribes mid-send is skipped.
