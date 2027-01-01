# Multi-Tenant Dealer Product Catalog

A browser-based catalog MVP for manufacturers and their dealers.

## Version 1 behavior

- Each manufacturer is a tenant with a single authorized manufacturer account. A manufacturer can register from the sign-in page, choose a manufacturer ID, and sign in immediately. No review is required for a new manufacturer right now.
- When a dealer registers, the dealer selects the manufacturer ID they want to join.
- A manufacturer creates dealer records, products, and dealer-product assignments. On **Dealers**, the manufacturer can open a dealer to see its code, status, Keycloak dealer ID, created date, and assigned products, and can disable or enable the account. A disabled dealer cannot view the catalog. On **Assignments**, the manufacturer picks an enabled dealer, opens the product dropdown, searches for products, ticks them to add, and can use **Select all** before saving. The right-hand list shows the products assigned to that dealer.
- The manufacturer workspace uses a sidebar for **Products**, **Dealers**, **Applications**, **Assignments**, and **Orders**. Use **Add product** or **Add dealer** to open the create form. The dealer workspace uses the same sidebar layout for **Products**, **Cart**, and **My Orders**.
- A manufacturer can open a product, update its details, upload or change its image, set a percent or amount discount, and archive or unarchive it. Products are not deleted. The product list shows the most recently added or updated products first.
- On **Products**, the manufacturer can **Export** the full catalog as JSON or CSV and **Import** either format. Imported rows are matched by SKU: existing products are updated and new SKUs are added. Fields left out of the file keep their current values. The file is checked before saving, and any invalid row stops the whole import. Images and dealer assignments are not changed by an import.
- The product catalog price is the default. On a dealer’s detail page, the manufacturer can set a dealer-only price for each assigned product and an extra dealer discount. A dealer sees only its own prices. Other dealers cannot load those prices.
- Assigned products are returned to an enabled dealer with that dealer’s list price. Product discount is applied first, then the dealer discount. Archived products stay hidden from dealers. Disabled dealers cannot load the catalog.
- Dealer catalog cards show the dealer’s current list price. If a product or dealer discount is set, that list price is shown struck through and the price after both discounts is shown beside it.
- Uploaded product images appear on the manufacturer product list and in the dealer catalog. Products without an image keep the letter or placeholder fallback.
- Dealer accounts can be provisioned in Keycloak by the operator after the manufacturer creates the dealer record. A dealer can also register from the sign-in page, select a manufacturer ID, choose a password, and wait for that manufacturer to approve the request. After approval the dealer signs in with that email and password. The catalog stays empty until products are assigned.
- Keycloak authenticates users; the API verifies access tokens and enforces roles, tenant ownership, and dealer assignments.
- Signed-in users can update their own name, nickname, email, and profile picture from **My Profile**. Username cannot be changed. After login, the area under the Dealer Catalog name shows `Welcome` with the nickname when one is saved, otherwise the username.
- The catalog supports light and dark mode. The theme switch is available on the sign-in page and in the sidebar, and the chosen theme is remembered in the browser.
- Dealers can add assigned products to a cart and place an order. Checkout collects the ship-to name, contact person, phone numbers, email, shipping address, delivery instructions, GSTIN, and billing address, and saves them on the order. These fields are prefilled from the dealer's previous order. An optional purchase-order number, requested delivery date, and note can be added. Quantities respect each product's minimum order quantity. Cart and checkout use the dealer’s list price, then the product discount, then the dealer discount. GST is added to that discounted price. The API recalculates prices and stores a snapshot of each item on the order. Dealers can track orders under **My Orders** and cancel an order while it is still submitted.
- The manufacturer reviews orders on the **Orders** page in the sidebar, filters them by status, dealer, and date, and accepts or rejects them. Accepted orders move from Confirmed to Dispatched to Delivered. Each dealer's detail page also shows its order history.
- The dealer portal is online-only. Quotations, mobile/offline access, variants, and configurable attributes are not implemented yet.

## Stack

- React + TypeScript + Vite browser application
- TypeScript + Fastify API
- PostgreSQL + Prisma
- Keycloak OIDC authentication

## Local development

Requirements: Node.js 22+, npm, and Docker.

1. Copy `.env.example` to `api/.env` and `web/.env.example` to `web/.env.local`.
2. Start local PostgreSQL, Keycloak, and Mailpit:

   ```sh
   docker compose up -d
   ```

3. Install dependencies, generate Prisma Client, and create the local schema:

   ```sh
   npm install
   npm run db:generate
   npm run db:push
   ```

4. Create the local manufacturer and dealer logins, plus the matching tenant and dealer records:

   ```sh
   ./scripts/bootstrap-local-logins.sh
   ```

   This creates:

   - Manufacturer: `m-admin` / `password`
   - Dealer: `dealer-user` / `password`
   - Tenant: `manufacturer-demo`
   - Dealer record: `DLR-001`

5. Load dummy products. The script creates catalog records only. It does not assign products to a dealer:

   ```sh
   ./scripts/load-demo-catalog.sh
   ```

   Default dummy SKUs: `BTL-001`, `MTR-050`, `PIP-010`, `PMP-100`, `PMP-110`, `PMP-200`, `SEL-010`, `VLV-200`. The script also restores the saved product images, discounts, and catalog details. `SEL-010` has no image.

   Re-running the script updates the same SKUs and reloads their images. To add one product:

   ```sh
   ./scripts/load-demo-catalog.sh --sku PMP-200 --name "Valve kit" --price 2500.00 --description "Spare valve kit"
   ```

   After loading products, sign in as `m-admin`, open **Assignments**, choose `DLR-001`, open the product dropdown, search or tick products to add, and save. Use **Select all** to tick every listed product. The assigned product list on the right shows what that dealer can see. `dealer-user` sees a product only after that assignment is saved.

   To load the dummy products and assign them to `DLR-001` in one step:

   ```sh
   ./scripts/load-demo-catalog.sh --assign
   ```

   The same commands are also available as `npm run db:bootstrap-logins` and `npm run db:load-demo-catalog`.

6. Start the API and web app:

   ```sh
   npm run dev
   ```

   Open <http://localhost:5173> and choose **Sign in** to continue through Keycloak as `m-admin` to manage products and assignments, or as `dealer-user` to view assigned products. Choose **Register as a manufacturer** to create a new manufacturer account, or **Register as a dealer** to submit a registration request. Use **My Profile** in the account menu to change your name, nickname, email, or profile picture. Username stays read-only. Use the theme switch to change between light and dark mode.

   To try manufacturer registration, choose **Register as a manufacturer**, create the account, then sign in with that email and password. The new manufacturer ID is shown after registration and on **Dealers**. To try dealer registration, choose **Register as a dealer**, select a manufacturer ID such as `manufacturer-demo`, submit the form, then sign in as that manufacturer and review the request under **Applications**. After approval, the dealer can sign in with the email and password from the registration form.

After pulling schema changes, run `npm run db:push` so the `UserProfile` table exists. Profile name and email updates are written to Keycloak and stored in PostgreSQL. Profile pictures are stored in PostgreSQL. The API uses the local Keycloak admin credentials in `api/.env` to keep the signed-in user's Keycloak account in sync.

The browser app requests `openid tenant-context`. The `tenant-context` scope adds `sub`, `tenant_id`, `dealer_id`, and `realm_access.roles` to the access token.

The imported realm defines the browser OIDC client, API audience, `manufacturer` and `dealer` roles, and the `tenant-context` mappers. Its user profile registers `tenant_id` and `dealer_id` as admin-managed attributes so Keycloak saves them on users.

Keycloak imports a realm JSON only when creating the realm; editing the file does not update an existing realm. The current realm file declares a top-level `clientScopes` array with only `tenant-context`. On a fresh import, Keycloak treats that array as the full scope list and does not create the built-in scopes such as `profile`, `email`, `basic`, `roles`, `web-origins`, and `acr`. Requesting `profile` then fails with `invalid_scope`. Until the realm import includes those built-in scopes, keep the web scope as `openid tenant-context`.

For an existing realm, ensure **Client scopes → tenant-context → Mappers** includes a **User Realm Role** mapper with token claim `realm_access.roles` and **Add to access token** enabled, plus a **Subject (sub)** mapper with **Add to access token** enabled. Under **Realm settings → User profile**, register `tenant_id` and `dealer_id` as attributes editable by admins; otherwise Keycloak may discard those custom attributes when users are created or updated.

### Start from a clean local environment

```sh
docker compose down -v
docker compose up -d
npm run db:push
./scripts/bootstrap-local-logins.sh
./scripts/load-demo-catalog.sh
npm run dev
```

`docker compose down -v` deletes the Postgres volume. Recreating Keycloak also drops local users, so run the bootstrap script again after Keycloak comes back up. The catalog script reloads dummy products and their images without assigning them. Clear the browser session or use a private window if an old Keycloak login is still stored.

### Manual manufacturer setup

Use this only if you are not running `./scripts/bootstrap-local-logins.sh`.

1. Open Keycloak at <http://localhost:8080>, sign in with the local-only bootstrap credentials `admin` / `local-dev-only`, and open the `dealer-catalog` realm.
2. Create one manufacturer user. Set its `tenant_id` user attribute to the value in `.env` (`BOOTSTRAP_TENANT_ID`), and assign the `manufacturer` realm role. Set a password through Keycloak; do not use the local bootstrap credentials outside development.
3. Copy that Keycloak user's ID (the `sub` claim) into `BOOTSTRAP_MANUFACTURER_SUB` in `.env`, then create the tenant:

   ```sh
   npm run db:bootstrap-tenant
   ```

### Provision a dealer login

The local bootstrap script already creates `dealer-user` for `DLR-001`. A new dealer can register from the sign-in page, or you can use the steps below for any additional dealer.

1. In the manufacturer portal, create the dealer record and copy its record ID.
2. In the Keycloak `dealer-catalog` realm, create the dealer's user, set its `tenant_id` to the manufacturer's tenant ID, and set `dealer_id` to the copied dealer record ID.
3. Assign the `dealer` realm role and set the dealer user's password.
4. Assign products to the dealer in the portal. Dummy products stay hidden from the dealer until this assignment exists.

Dealer IDs are authorization context, not secrets. The API still checks that the dealer is active, belongs to the token's tenant, and has assignments for the products it requests.

## API outline

- `GET /health` — process health
- `GET /api/me` — authenticated role and tenant context
- `GET /api/me/profile`, `PUT /api/me/profile` — signed-in user's name, nickname, and email. Username is returned and cannot be updated.
- `POST /api/me/profile/picture`, `DELETE /api/me/profile/picture` — upload or remove the signed-in user's profile picture
- `GET /api/catalog` — only the authenticated dealer's assigned active products
- `GET /api/orders`, `POST /api/orders`, `GET /api/orders/:id`, `GET /api/orders/last-delivery`, `POST /api/orders/:id/cancel` — dealer orders
- `GET /api/admin/orders`, `GET /api/admin/orders/:id`, `POST /api/admin/orders/:id/status` — manufacturer order management
- `GET /api/admin/products`, `POST /api/admin/products`
- `POST /api/admin/products/import` — validate (`dryRun: true`) or apply a JSON or CSV product import
- `GET /api/admin/products/:id`, `PUT /api/admin/products/:id`
- `POST /api/admin/products/:id/image`, `DELETE /api/admin/products/:id/image`
- `POST /api/admin/products/:id/archive`, `POST /api/admin/products/:id/unarchive`
- `POST /api/onboard/manufacturers` — public manufacturer self-registration
- `GET /api/onboard`, `POST /api/onboard/applications`, `POST /api/onboard/activate` — public dealer registration. Applications must include the manufacturer ID.
- `GET /api/admin/onboarding`, `PUT /api/admin/onboarding` — whether dealer applications are open
- `GET /api/admin/dealer-applications`, `GET /api/admin/dealer-applications/:id`, `POST /api/admin/dealer-applications/:id/approve`, `POST /api/admin/dealer-applications/:id/reject`, `POST /api/admin/dealer-applications/:id/resend-activation` — manufacturer application review
- `GET /api/admin/dealers`, `POST /api/admin/dealers`, `GET /api/admin/dealers/:id`
- `PUT /api/admin/dealers/:id/discount` — set or clear the dealer-level discount
- `PUT /api/admin/dealers/:id/products/:productId/price`, `DELETE /api/admin/dealers/:id/products/:productId/price` — set or clear a dealer-only product price
- `POST /api/admin/dealers/:id/disable`, `POST /api/admin/dealers/:id/enable`
- `GET /api/admin/assignments`, `POST /api/admin/assignments`, `PUT /api/admin/assignments`
- `DELETE /api/admin/assignments/:dealerId/:productId`

Manufacturer product, dealer, assignment, dealer price, order, application, and profile changes are recorded in the tenant-scoped audit table. After pulling schema changes, run `npm run db:push` so tenant slugs, dealer applications, and saved dealer profiles exist.

## Before production

Replace local bootstrap and Keycloak admin credentials, configure HTTPS and production redirect origins, use managed secrets and database hosting, establish backups and restore testing, and complete security and load testing. The initial local Docker setup and the current workflow are development scaffolding, not production deployment configuration. Use a dedicated Keycloak client with limited user-management rights instead of the local bootstrap admin account.
