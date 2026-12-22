import bcrypt from 'bcryptjs';
import { DEFAULT_STAFF_ROLE_PERMISSIONS } from '../middleware/auth.js';
import { env } from '../config/env.js';
import {
  AdminStaffAssignment,
  AdminStaffRole,
  CommissionRule,
  MembershipPlan,
  NotificationTemplate,
} from '../models/Enterprise.js';
import { User, UserRole } from '../models/User.js';
import { B2BCategoryConfig, BUSINESS_CATEGORIES, WHOLESALER_CATEGORIES } from '../models/Business.js';
import { ensureDefaultCmsPagesAndSettings } from '../services/cmsService.js';

export async function ensureEnterpriseDefaults() {
  await ensureDefaultCmsPagesAndSettings();
  const existingRoles = await AdminStaffRole.countDocuments();
  if (existingRoles === 0) {
    await AdminStaffRole.insertMany([
      { code: 'super_admin', name: 'Super Administrator', description: 'Unrestricted platform & staff control', permissions: DEFAULT_STAFF_ROLE_PERMISSIONS.super_admin, isSystemRole: true },
      { code: 'admin', name: 'Platform Admin', description: 'Day-to-day platform operations without staff role changes', permissions: DEFAULT_STAFF_ROLE_PERMISSIONS.admin, isSystemRole: true },
      { code: 'operations_manager', name: 'Operations Manager', description: 'Orders, delivery, pincodes, categories, moderation', permissions: DEFAULT_STAFF_ROLE_PERMISSIONS.operations_manager, isSystemRole: true },
      { code: 'finance_manager', name: 'Finance Manager', description: 'Payments, refunds, settlements, commissions, credit monitoring', permissions: DEFAULT_STAFF_ROLE_PERMISSIONS.finance_manager, isSystemRole: true },
      { code: 'verification_officer', name: 'Seller Verification Officer', description: 'KYC and shop/wholesaler/delivery verifications', permissions: DEFAULT_STAFF_ROLE_PERMISSIONS.verification_officer, isSystemRole: true },
      { code: 'support_manager', name: 'Support Manager', description: 'Tickets, complaints, refunds assistance', permissions: DEFAULT_STAFF_ROLE_PERMISSIONS.support_manager, isSystemRole: true },
      { code: 'analyst', name: 'Business Analyst', description: 'Read-only analytics, reports, audit logs', permissions: DEFAULT_STAFF_ROLE_PERMISSIONS.analyst, isSystemRole: true },
    ]);
  }

  const existingRules = await CommissionRule.countDocuments();
  if (existingRules === 0) {
    const admin = await User.findOne({ roles: 'super_admin' });
    await CommissionRule.insertMany([
      {
        code: 'B2C_ORDER_DEFAULT',
        name: 'Standard B2C Retail Order Commission',
        channel: 'b2c',
        revenueType: 'order_commission',
        feeMode: 'percentage',
        rateBps: 300,
        fixedPaise: 0,
        minFeePaise: 500,
        maxFeePaise: 25000,
        version: 1,
        effectiveFrom: new Date(Date.now() - 86400000),
        isActive: true,
        createdBy: admin?._id,
      },
      {
        code: 'B2B_ORDER_DEFAULT',
        name: 'Standard B2B Wholesale Commission',
        channel: 'b2b',
        revenueType: 'order_commission',
        feeMode: 'percentage',
        rateBps: 150,
        fixedPaise: 0,
        minFeePaise: 2500,
        maxFeePaise: 150000,
        version: 1,
        effectiveFrom: new Date(Date.now() - 86400000),
        isActive: true,
        createdBy: admin?._id,
      },
    ]);
  }

  const existingPlans = await MembershipPlan.countDocuments();
  if (existingPlans === 0) {
    await MembershipPlan.insertMany([
      {
        code: 'KIRANA_PRO_MONTHLY',
        name: 'Kirana Pro POS + Khata Suite',
        targetRole: 'retail_shopkeeper',
        billingCycle: 'monthly',
        pricePaise: 99900,
        commissionDiscountBps: 50,
        benefits: ['Unlimited POS Billing', 'Digital Khata SMS Reminders', 'Priority Bhopal Discovery'],
        isActive: true,
      },
      {
        code: 'WHOLESALE_GROWTH_QUARTERLY',
        name: 'Wholesaler Growth & RFQ Priority',
        targetRole: 'wholesaler',
        billingCycle: 'quarterly',
        pricePaise: 499900,
        commissionDiscountBps: 25,
        benefits: ['Featured B2B Placement', 'Automated Quantity Slab Sync', 'Supplier Credit Analytics'],
        isActive: true,
      },
      {
        code: 'BUYER_PRIME_YEARLY',
        name: 'B2B Buyer Zero-Delivery Membership',
        targetRole: 'business_buyer',
        billingCycle: 'yearly',
        pricePaise: 299900,
        commissionDiscountBps: 0,
        benefits: ['Dedicated Account Desk', 'Contract Pricing Alerts', 'Priority Dispatch'],
        isActive: true,
      },
    ]);
  }

  const existingTemplates = await NotificationTemplate.countDocuments();
  if (existingTemplates === 0) {
    await NotificationTemplate.insertMany([
      {
        event: 'ORDER_CREATED',
        titleTemplate: 'New Order {{orderNumber}}',
        bodyTemplate: 'Order {{orderNumber}} worth ₹{{amountRupees}} has been placed.',
        enabledChannels: ['in_app', 'email', 'sms'],
        isActive: true,
      },
      {
        event: 'ORDER_ACCEPTED',
        titleTemplate: 'Order {{orderNumber}} Accepted',
        bodyTemplate: 'Seller accepted your order {{orderNumber}} and is packing items.',
        enabledChannels: ['in_app', 'whatsapp'],
        isActive: true,
      },
      {
        event: 'PAYMENT_VERIFIED',
        titleTemplate: 'Payment Verified for {{orderNumber}}',
        bodyTemplate: 'Payment of ₹{{amountRupees}} succeeded.',
        enabledChannels: ['in_app', 'email'],
        isActive: true,
      },
      {
        event: 'CREDIT_GRANTED',
        titleTemplate: 'Khata Credit Recorded',
        bodyTemplate: 'Credit entry {{txnRef}} for ₹{{amountRupees}} recorded in your Digital Khata.',
        enabledChannels: ['in_app', 'sms'],
        isActive: true,
      },
    ]);
  }

  const existingB2BCats = await B2BCategoryConfig.countDocuments();
  if (existingB2BCats === 0) {
    const businessDocs = BUSINESS_CATEGORIES.map((name, idx) => ({
      kind: 'business_buyer' as const,
      name,
      slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
      requiresGstin: ['Hotels', 'Supermarkets'].includes(name),
      displayOrder: idx + 1,
      isActive: true,
    }));
    const wholesalerDocs = WHOLESALER_CATEGORIES.map((name, idx) => ({
      kind: 'wholesaler' as const,
      name,
      slug: `ws-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`,
      requiresGstin: true,
      displayOrder: idx + 1,
      isActive: true,
    }));
    await B2BCategoryConfig.insertMany([...businessDocs, ...wholesalerDocs]);
  }

  // Configure authorized primary Super Admin mobile (hashes optional SUPER_ADMIN_PASSWORD from server env when unset)
  const adminMobile = env.SUPER_ADMIN_MOBILE;
  let primaryAdmin = await User.findOne({ mobile: adminMobile }).select('+passwordHash');
  const initialAdminHash = env.SUPER_ADMIN_PASSWORD
    ? await bcrypt.hash(env.SUPER_ADMIN_PASSWORD, 10)
    : undefined;
  if (!primaryAdmin) {
    primaryAdmin = await User.create({
      fullName: 'RashanHub Super Admin',
      mobile: adminMobile,
      passwordHash: initialAdminHash,
      roles: ['super_admin', 'customer'],
      activeRole: 'super_admin',
    });
  } else {
    if (!primaryAdmin.roles.includes('super_admin')) {
      primaryAdmin.roles.push('super_admin');
    }
    if (!primaryAdmin.passwordHash && initialAdminHash) {
      primaryAdmin.passwordHash = initialAdminHash;
    }
    primaryAdmin.activeRole = 'super_admin';
    await primaryAdmin.save();
  }
  await UserRole.updateOne(
    { userId: primaryAdmin._id, role: 'super_admin' },
    { $setOnInsert: { userId: primaryAdmin._id, role: 'super_admin', approvalStatus: 'approved', approvedBy: primaryAdmin._id } },
    { upsert: true }
  );

  const superAdmins = await User.find({ roles: 'super_admin' }).select('_id');
  for (const sa of superAdmins) {
    await AdminStaffAssignment.updateOne(
      { userId: sa._id },
      { $setOnInsert: { userId: sa._id, staffRoleCode: 'super_admin', assignedBy: sa._id, isActive: true } },
      { upsert: true }
    );
  }
}
