/* eslint-disable no-console */
import argon2 from 'argon2';
import { prisma } from '../src/config/database';
import { seedCategories } from './seed';

/**
 * Idempotent Demo Marketplace Seed Script (for isolated test / explicitly authorized dev DBs).
 * Usage:
 *   ALLOW_DEMO_SEED=true DEMO_SEED_PASSWORD="StrongPassword123!" \
 *   DATABASE_URL="postgresql://kivora_test:kivora_test_only@localhost:5433/kivora_test_db?schema=public" \
 *   pnpm --filter @kivora/backend exec tsx prisma/seed-demo.ts
 */
async function main() {
  const dbUrl = process.env.DATABASE_URL || '';
  const allowSeed = process.env.ALLOW_DEMO_SEED === 'true';
  const isTestDb = dbUrl.includes('kivora_test') || dbUrl.includes(':5433/');

  if (!isTestDb && !allowSeed) {
    throw new Error(
      'SAFETY ABORT: Refusing to run demo seed against a non-test database. Set ALLOW_DEMO_SEED=true only when explicitly authorized.'
    );
  }

  const demoPassword = process.env.DEMO_SEED_PASSWORD;
  if (!demoPassword || demoPassword.length < 10) {
    throw new Error(
      'DEMO_SEED_PASSWORD must be provided via environment variable (min 10 chars). Refusing hardcoded credentials.'
    );
  }

  console.info('Seeding Kivora demo marketplace data...');
  await seedCategories();

  const passwordHash = await argon2.hash(demoPassword, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 4,
  });

  // 1. Admin
  await prisma.user.upsert({
    where: { email: 'demo.admin@kivora.example' },
    update: {},
    create: {
      email: 'demo.admin@kivora.example',
      passwordHash,
      role: 'ADMIN',
      isActive: true,
      customerProfile: { create: { firstName: 'Demo', lastName: 'Admin' } },
    },
  });

  // 2. Two Approved Sellers + Stores
  const sellersConfig = [
    {
      email: 'seller.heritage@kivora.example',
      phone: '9800000001',
      firstName: 'Aarav',
      lastName: 'Kulkarni',
      panNumber: 'DMPAX1001A',
      gstin: '27DMPAX1001A1Z5',
      storeName: 'Heritage Loom Studio',
      storeSlug: 'heritage-loom-studio',
      description: 'Handcrafted ethnic textiles, leather footwear, and artisan accessories.',
    },
    {
      email: 'seller.earthcraft@kivora.example',
      phone: '9800000002',
      firstName: 'Meera',
      lastName: 'Nair',
      panNumber: 'DMPAX1002B',
      gstin: '29DMPAX1002B1Z5',
      storeName: 'Earthcraft Home & Pantry',
      storeSlug: 'earthcraft-home-pantry',
      description: 'Small-batch ceramics, organic rugs, estate teas, and raw forest honey.',
    },
  ];

  const stores: Array<{ id: string; slug: string }> = [];
  for (const sc of sellersConfig) {
    const user = await prisma.user.upsert({
      where: { email: sc.email },
      update: {},
      create: {
        email: sc.email,
        phone: sc.phone,
        passwordHash,
        role: 'SELLER',
        isActive: true,
        customerProfile: { create: { firstName: sc.firstName, lastName: sc.lastName } },
        sellerProfile: {
          create: {
            panNumber: sc.panNumber,
            gstin: sc.gstin,
            kycVerified: true,
            kycSubmittedAt: new Date(),
            kycApprovedAt: new Date(),
            store: {
              create: {
                name: sc.storeName,
                slug: sc.storeSlug,
                description: sc.description,
                status: 'ACTIVE',
                commissionRate: 10,
                balance: { create: {} },
              },
            },
          },
        },
      },
      include: { sellerProfile: { include: { store: true } } },
    });
    if (user.sellerProfile?.store) {
      stores.push({ id: user.sellerProfile.store.id, slug: user.sellerProfile.store.slug });
    }
  }

  // 3. Customers + Addresses
  const customersConfig = [
    {
      email: 'customer.ananya@kivora.example',
      phone: '9800000011',
      firstName: 'Ananya',
      lastName: 'Rao',
    },
    {
      email: 'customer.kabir@kivora.example',
      phone: '9800000012',
      firstName: 'Kabir',
      lastName: 'Sen',
    },
  ];
  for (const cc of customersConfig) {
    const user = await prisma.user.upsert({
      where: { email: cc.email },
      update: {},
      create: {
        email: cc.email,
        phone: cc.phone,
        passwordHash,
        role: 'CUSTOMER',
        isActive: true,
        customerProfile: { create: { firstName: cc.firstName, lastName: cc.lastName } },
      },
    });
    const addrCount = await prisma.address.count({ where: { userId: user.id } });
    if (addrCount === 0) {
      await prisma.address.create({
        data: {
          userId: user.id,
          recipientName: `${cc.firstName} ${cc.lastName}`,
          phone: cc.phone,
          street: '42 Artisan Boulevard, Indiranagar',
          city: 'Bengaluru',
          state: 'Karnataka',
          postalCode: '560038',
          country: 'India',
          isDefault: true,
        },
      });
    }
  }

  // 4. 20 Realistic Products across both stores with variants & inventory
  const categories = await prisma.category.findMany();
  const catBySlug = new Map(categories.map((c) => [c.slug, c.id]));
  const fallbackCatId = categories[0]!.id;

  const catalog: Array<{
    storeIdx: 0 | 1;
    catSlug: string;
    name: string;
    slug: string;
    desc: string;
    price: number;
    sku: string;
    attr: string;
    qty: number;
  }> = [
    {
      storeIdx: 0,
      catSlug: 'mens-footwear',
      name: 'Handcrafted Tan Leather Loafer',
      slug: 'demo-tan-leather-loafer',
      desc: 'Vegetable-tanned full-grain leather penny loafer.',
      price: 3499,
      sku: 'DEMO-LOAF-01',
      attr: 'Size 8',
      qty: 20,
    },
    {
      storeIdx: 0,
      catSlug: 'mens-footwear',
      name: 'Espresso Suede Chelsea Boot',
      slug: 'demo-espresso-chelsea-boot',
      desc: 'Goodyear-welted suede boot with crepe sole.',
      price: 5299,
      sku: 'DEMO-BOOT-02',
      attr: 'Size 9',
      qty: 15,
    },
    {
      storeIdx: 0,
      catSlug: 'mens-apparel',
      name: 'Natural Belgian Linen Shirt',
      slug: 'demo-linen-shirt',
      desc: 'Breathable hand-finished linen shirt.',
      price: 2199,
      sku: 'DEMO-SHRT-03',
      attr: 'Medium',
      qty: 30,
    },
    {
      storeIdx: 0,
      catSlug: 'mens-apparel',
      name: 'Indigo Block-Print Kurta',
      slug: 'demo-indigo-kurta',
      desc: 'Organic cotton kurta dyed with natural indigo.',
      price: 1899,
      sku: 'DEMO-KURT-04',
      attr: 'Large',
      qty: 25,
    },
    {
      storeIdx: 0,
      catSlug: 'mens-accessories',
      name: 'Bridle Leather Classic Belt',
      slug: 'demo-bridle-belt',
      desc: 'Solid brass buckle on thick bridle leather.',
      price: 1299,
      sku: 'DEMO-BELT-05',
      attr: '34 in',
      qty: 40,
    },
    {
      storeIdx: 0,
      catSlug: 'mens-accessories',
      name: 'Minimalist Bifold Wallet',
      slug: 'demo-bifold-wallet',
      desc: 'Slim stitched saddle-leather card wallet.',
      price: 1499,
      sku: 'DEMO-WALL-06',
      attr: 'Brown',
      qty: 35,
    },
    {
      storeIdx: 0,
      catSlug: 'womens-ethnic-wear',
      name: 'Chanderi Silk Handloom Saree',
      slug: 'demo-chanderi-saree',
      desc: 'Featherlight silk-cotton saree with zari border.',
      price: 6499,
      sku: 'DEMO-SARE-07',
      attr: 'Ivory Gold',
      qty: 12,
    },
    {
      storeIdx: 0,
      catSlug: 'womens-ethnic-wear',
      name: 'Embroidered Cotton Kurta Set',
      slug: 'demo-cotton-kurta-set',
      desc: 'Two-piece hand-embroidered festive kurta.',
      price: 2999,
      sku: 'DEMO-WKUR-08',
      attr: 'Small',
      qty: 18,
    },
    {
      storeIdx: 0,
      catSlug: 'womens-western-wear',
      name: 'Tailored Sand Linen Trousers',
      slug: 'demo-linen-trousers',
      desc: 'High-waist relaxed linen trousers.',
      price: 2499,
      sku: 'DEMO-TROU-09',
      attr: 'Medium',
      qty: 22,
    },
    {
      storeIdx: 0,
      catSlug: 'womens-jewelry',
      name: 'Hammered Brass Cuff Bracelet',
      slug: 'demo-brass-cuff',
      desc: 'Artisan-forged adjustable brass cuff.',
      price: 899,
      sku: 'DEMO-CUFF-10',
      attr: 'Free Size',
      qty: 50,
    },
    {
      storeIdx: 1,
      catSlug: 'artisan-ceramics',
      name: 'Speckled Stoneware Mug Set',
      slug: 'demo-stoneware-mugs',
      desc: 'Set of 2 wheel-thrown ceramic coffee mugs.',
      price: 1199,
      sku: 'DEMO-MUG-11',
      attr: '300 ml',
      qty: 40,
    },
    {
      storeIdx: 1,
      catSlug: 'artisan-ceramics',
      name: 'Matte Terracotta Serving Bowl',
      slug: 'demo-terracotta-bowl',
      desc: 'Hand-glazed wide salad & pasta bowl.',
      price: 1799,
      sku: 'DEMO-BOWL-12',
      attr: '10 in',
      qty: 16,
    },
    {
      storeIdx: 1,
      catSlug: 'artisan-ceramics',
      name: 'Fluted Minimalist Flower Vase',
      slug: 'demo-fluted-vase',
      desc: 'Architectural matte cream ceramic vase.',
      price: 1599,
      sku: 'DEMO-VASE-13',
      attr: 'Tall',
      qty: 20,
    },
    {
      storeIdx: 1,
      catSlug: 'handwoven-rugs',
      name: 'Geometric Jute Cotton Dhurrie',
      slug: 'demo-jute-dhurrie',
      desc: 'Flatweave reversible living room rug.',
      price: 4299,
      sku: 'DEMO-RUG-14',
      attr: '4x6 ft',
      qty: 10,
    },
    {
      storeIdx: 1,
      catSlug: 'handwoven-rugs',
      name: 'Woven Waffle Organic Throw',
      slug: 'demo-waffle-throw',
      desc: 'Soft combed organic cotton sofa throw.',
      price: 1999,
      sku: 'DEMO-THRW-15',
      attr: 'Cream',
      qty: 28,
    },
    {
      storeIdx: 1,
      catSlug: 'estate-teas-coffees',
      name: 'Darjeeling First Flush Tea',
      slug: 'demo-darjeeling-tea',
      desc: 'Single-estate loose leaf spring harvest.',
      price: 699,
      sku: 'DEMO-TEA-16',
      attr: '100 g',
      qty: 60,
    },
    {
      storeIdx: 1,
      catSlug: 'estate-teas-coffees',
      name: 'Araku Valley Whole Bean Coffee',
      slug: 'demo-araku-coffee',
      desc: 'Medium-roast shade-grown arabica beans.',
      price: 799,
      sku: 'DEMO-COFF-17',
      attr: '250 g',
      qty: 45,
    },
    {
      storeIdx: 1,
      catSlug: 'craft-preserves',
      name: 'Wild Nilgiri Forest Honey',
      slug: 'demo-forest-honey',
      desc: 'Raw unfiltered multifloral mountain honey.',
      price: 549,
      sku: 'DEMO-HONY-18',
      attr: '350 g',
      qty: 50,
    },
    {
      storeIdx: 1,
      catSlug: 'craft-preserves',
      name: 'Alphonso Mango Spice Preserve',
      slug: 'demo-mango-preserve',
      desc: 'Small-batch fruit preserve with cardamom.',
      price: 399,
      sku: 'DEMO-JAM-19',
      attr: '220 g',
      qty: 55,
    },
    {
      storeIdx: 1,
      catSlug: 'craft-preserves',
      name: 'Lakadong Heirloom Turmeric',
      slug: 'demo-lakadong-turmeric',
      desc: 'High-curcumin stone-ground Meghalaya turmeric.',
      price: 349,
      sku: 'DEMO-TURM-20',
      attr: '150 g',
      qty: 70,
    },
  ];

  for (const p of catalog) {
    const storeId = stores[p.storeIdx]!.id;
    const categoryId = catBySlug.get(p.catSlug) ?? fallbackCatId;

    const existing = await prisma.product.findUnique({ where: { slug: p.slug } });
    if (existing) continue;

    await prisma.product.create({
      data: {
        storeId,
        categoryId,
        name: p.name,
        slug: p.slug,
        description: p.desc,
        status: 'ACTIVE',
        images: {
          create: {
            url: `https://placehold.co/800x800/F2E8DA/3B2418.png?text=${encodeURIComponent(p.sku)}`,
            publicId: `demo/${p.slug}`,
            isPrimary: true,
            order: 0,
          },
        },
        variants: {
          create: {
            sku: p.sku,
            price: p.price,
            attributes: [{ attributeName: 'Option', value: p.attr }],
            isAvailable: true,
            inventory: { create: { quantity: p.qty, reservedQuantity: 0, lowStockThreshold: 5 } },
          },
        },
      },
    });
  }

  // 5. Sample Coupons (Platform + Store-scoped)
  await prisma.coupon.upsert({
    where: { code: 'KIVORA10' },
    update: {},
    create: {
      code: 'KIVORA10',
      discountType: 'PERCENTAGE',
      discountValue: 10,
      minOrderAmount: 500,
      maxDiscountAmount: 500,
      usageLimit: 1000,
      isActive: true,
    },
  });

  await prisma.coupon.upsert({
    where: { code: 'HERITAGE200' },
    update: {},
    create: {
      code: 'HERITAGE200',
      discountType: 'FIXED_AMOUNT',
      discountValue: 200,
      minOrderAmount: 1000,
      storeId: stores[0]!.id,
      usageLimit: 500,
      isActive: true,
    },
  });

  console.info('✓ Demo marketplace seed complete (20 products, 2 stores, 2 customers, 2 coupons).');
}

main()
  .catch((err) => {
    console.error('Demo seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
