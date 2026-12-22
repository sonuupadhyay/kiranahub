import { Router } from 'express';
import fs from 'fs/promises';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import path from 'path';
import { Types } from 'mongoose';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { AuthenticatedRequest, recordAudit, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import {
  CMSApproval,
  CMSAuditLog,
  CMSContentVersion,
  CMSMedia,
  CMSScheduledPublication,
} from '../../models/CmsManagement.js';
import { CMSPage, FAQ } from '../../models/Platform.js';
import {
  CMS_MEDIA_STORAGE_DIR,
  checkPolicyBackendAlignment,
  ensureDefaultCmsPagesAndSettings,
  executePublishPage,
  getCmsDashboardData,
  getOrCreateCmsSettings,
  processDueScheduledPublications,
  recordCmsAudit,
  sanitizeCmsHtml,
  sanitizeUrl,
  snapshotPageVersion,
  storeCmsMediaAsset,
  stripHtmlToText,
} from '../../services/cmsService.js';
import { publishDomainEvent } from '../../services/events.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';

const router = Router();

const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

const slugRegex = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isSuperAdminReq(req: AuthenticatedRequest): boolean {
  return Boolean(req.user?.roles.includes('super_admin') || req.adminStaffRoleCode === 'super_admin');
}

// 1. SIDEBAR COUNTS FOR ALL 18 CMS-* SUBMENUS
router.get(
  '/sidebar-counts',
  requirePermission('cms.view'),
  asyncHandler(async (_req, res) => {
    await ensureDefaultCmsPagesAndSettings();
    const [totalPages, draftsCount, publishedCount, scheduledCount, versionsCount, mediaCount, faqsCount] =
      await Promise.all([
        CMSPage.countDocuments(),
        CMSPage.countDocuments({ status: 'draft' }),
        CMSPage.countDocuments({ isPublished: true, status: { $nin: ['unpublished', 'archived'] } }),
        CMSScheduledPublication.countDocuments({ status: 'scheduled' }),
        CMSContentVersion.countDocuments(),
        CMSMedia.countDocuments(),
        FAQ.countDocuments(),
      ]);

    return ok(res, {
      'cms-dashboard': totalPages,
      'cms-about-us': 1,
      'cms-contact-us': 1,
      'cms-faqs': faqsCount,
      'cms-terms': 1,
      'cms-privacy': 1,
      'cms-refund-policy': 1,
      'cms-cancellation-policy': 1,
      'cms-customer-credit-info': 1,
      'cms-retailer-terms': 1,
      'cms-wholesaler-terms': 1,
      'cms-lender-disclosures': 1,
      'cms-drafts': draftsCount,
      'cms-published': publishedCount,
      'cms-scheduled': scheduledCount,
      'cms-versions': versionsCount,
      'cms-media': mediaCount,
      'cms-settings': 1,
    });
  })
);

// 2. CMS DASHBOARD
router.get(
  '/dashboard',
  requirePermission('cms.view'),
  asyncHandler(async (_req, res) => {
    const data = await getCmsDashboardData();
    return ok(res, data);
  })
);

// 3. CMS PAGES LIST & DETAIL
router.get(
  '/pages',
  requirePermission('cms.view'),
  asyncHandler(async (req, res) => {
    await ensureDefaultCmsPagesAndSettings();
    const q: Record<string, unknown> = {};
    if (req.query.status && req.query.status !== 'all') {
      const st = String(req.query.status);
      if (st === 'published') q.isPublished = true;
      else q.status = st;
    }
    if (req.query.category && req.query.category !== 'all') q.category = String(req.query.category);
    if (req.query.audience && req.query.audience !== 'all') q.audience = String(req.query.audience);
    if (req.query.search) {
      const s = String(req.query.search).trim();
      q.$or = [
        { title: { $regex: s, $options: 'i' } },
        { slug: { $regex: s, $options: 'i' } },
      ];
    }
    const items = await CMSPage.find(q).sort({ updatedAt: -1 }).lean();
    return ok(res, { items });
  })
);

router.get(
  '/pages/:slug',
  requirePermission('cms.view'),
  asyncHandler(async (req, res) => {
    await ensureDefaultCmsPagesAndSettings();
    const slug = String(req.params.slug || '').toLowerCase();
    const page = await CMSPage.findOne({ slug }).lean();
    if (!page) throw new AppError(404, 'CMS page not found', 'NOT_FOUND');

    const [versions, scheduled, approvals] = await Promise.all([
      CMSContentVersion.find({ pageId: page._id }).sort({ versionNumber: -1 }).limit(30).lean(),
      CMSScheduledPublication.find({ pageId: page._id }).sort({ createdAt: -1 }).limit(10).lean(),
      CMSApproval.find({ pageId: page._id }).sort({ submittedAt: -1 }).limit(10).lean(),
    ]);

    return ok(res, { page, versions, scheduled, approvals });
  })
);

const upsertPageSchema = z.object({
  slug: z.string().trim().min(2).max(100).regex(slugRegex, 'Slug must be lowercase kebab-case').optional(),
  title: z.string().trim().min(2).max(180),
  titleHi: z.string().trim().max(180).optional(),
  contentHtml: z.string().min(1),
  contentHtmlHi: z.string().optional(),
  shortDescription: z.string().trim().max(400).optional(),
  shortDescriptionHi: z.string().trim().max(400).optional(),
  sectionType: z.enum(['legal', 'info']).default('info'),
  category: z.enum(['company', 'legal', 'policy', 'credit', 'seller', 'lender', 'general']).default('general'),
  audience: z.enum(['all', 'customer', 'retailer', 'wholesaler', 'business_buyer', 'lender']).default('all'),
  structuredData: z.record(z.unknown()).optional(),
  seo: z
    .object({
      seoTitle: z.string().max(160).optional(),
      seoTitleHi: z.string().max(160).optional(),
      metaDescription: z.string().max(320).optional(),
      metaDescriptionHi: z.string().max(320).optional(),
      canonicalUrl: z.string().max(300).optional(),
      ogTitle: z.string().max(160).optional(),
      ogDescription: z.string().max(320).optional(),
      ogImageUrl: z.string().max(400).optional(),
      noIndex: z.boolean().optional(),
    })
    .optional(),
  effectiveDate: z.string().optional(),
  reviewDate: z.string().optional(),
  changeSummary: z.string().max(240).optional(),
  autoSave: z.boolean().optional(),
});

function validateStructuredContacts(slug: string, sd?: Record<string, unknown>) {
  if (!sd || slug !== 'contact-us') return;
  if (sd.supportEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(sd.supportEmail))) {
    throw new AppError(400, 'Invalid Contact Us support email address', 'INVALID_EMAIL');
  }
  if (sd.supportPhone && !/^[+\d\s()-]{7,20}$/.test(String(sd.supportPhone))) {
    throw new AppError(400, 'Invalid Contact Us support phone number', 'INVALID_PHONE');
  }
  if (sd.mapUrl && !sanitizeUrl(String(sd.mapUrl), true)) {
    throw new AppError(400, 'Invalid Contact Us map URL', 'INVALID_URL');
  }
}

function cleanSeoObject(seo?: Record<string, unknown>) {
  if (!seo) return undefined;
  return {
    ...seo,
    canonicalUrl: seo.canonicalUrl ? sanitizeUrl(String(seo.canonicalUrl), true) : '',
    ogImageUrl: seo.ogImageUrl ? sanitizeUrl(String(seo.ogImageUrl), true) : '',
  };
}

// Create new CMS page (always starts as draft unless explicitly published through publish route)
router.post(
  '/pages',
  requirePermission('cms.create'),
  validate(upsertPageSchema.extend({ slug: z.string().trim().min(2).max(100).regex(slugRegex) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const slug = req.body.slug.toLowerCase();
    const existing = await CMSPage.findOne({ slug }).lean();
    if (existing) throw new AppError(409, `Slug "${slug}" already exists`, 'SLUG_EXISTS');

    validateStructuredContacts(slug, req.body.structuredData);

    const sanitizedHtml = sanitizeCmsHtml(req.body.contentHtml);
    const sanitizedHtmlHi = req.body.contentHtmlHi ? sanitizeCmsHtml(req.body.contentHtmlHi) : '';
    const plainEn = stripHtmlToText(sanitizedHtml);
    const plainHi = stripHtmlToText(sanitizedHtmlHi);
    const policyMismatchFlags = await checkPolicyBackendAlignment(slug, plainEn);

    const page = await CMSPage.create({
      slug,
      title: req.body.title,
      titleI18n: { en: req.body.title, hi: req.body.titleHi || '' },
      content: plainEn || req.body.title,
      contentI18n: { en: plainEn || req.body.title, hi: plainHi },
      sanitizedHtml,
      sanitizedHtmlHi,
      shortDescription: req.body.shortDescription || '',
      shortDescriptionI18n: { en: req.body.shortDescription || '', hi: req.body.shortDescriptionHi || '' },
      sectionType: req.body.sectionType,
      category: req.body.category,
      audience: req.body.audience,
      structuredData: req.body.structuredData || {},
      seo: cleanSeoObject(req.body.seo),
      effectiveDate: req.body.effectiveDate ? new Date(req.body.effectiveDate) : undefined,
      reviewDate: req.body.reviewDate ? new Date(req.body.reviewDate) : undefined,
      policyMismatchFlags,
      status: 'draft',
      isPublished: false,
      version: 1,
      lastSavedAt: new Date(),
      createdBy: req.user!._id,
      createdByName: req.user?.fullName || 'Admin',
      updatedBy: req.user!._id,
      updatedByName: req.user?.fullName || 'Admin',
    });

    await snapshotPageVersion({
      page,
      changeSummary: req.body.changeSummary || 'Created initial draft',
      actorId: req.user!._id,
      actorName: req.user?.fullName || 'Admin',
    });

    await recordCmsAudit({
      pageId: page._id,
      slug: page.slug,
      action: 'CMS_PAGE_CREATED',
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      summary: `Created draft CMS page /page/${slug}`,
      ipAddress: req.ip,
    });

    return ok(res, { page, policyMismatchFlags }, 'CMS draft page created', 201);
  })
);

// Edit / Save Draft (preserves published copy safely in CMSContentVersion if currently published; edits move working draft state cleanly)
router.put(
  '/pages/:slug',
  requirePermission('cms.edit'),
  validate(upsertPageSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    validateStructuredContacts(slug, req.body.structuredData);
    const settings = await getOrCreateCmsSettings();

    let page = await CMSPage.findOne({ slug });
    const sanitizedHtml = sanitizeCmsHtml(req.body.contentHtml);
    const sanitizedHtmlHi = req.body.contentHtmlHi ? sanitizeCmsHtml(req.body.contentHtmlHi) : '';
    const plainEn = stripHtmlToText(sanitizedHtml);
    const plainHi = stripHtmlToText(sanitizedHtmlHi);
    const policyMismatchFlags = await checkPolicyBackendAlignment(slug, plainEn);

    if (!page) {
      page = await CMSPage.create({
        slug,
        title: req.body.title,
        titleI18n: { en: req.body.title, hi: req.body.titleHi || '' },
        content: plainEn || req.body.title,
        contentI18n: { en: plainEn || req.body.title, hi: plainHi },
        sanitizedHtml,
        sanitizedHtmlHi,
        shortDescription: req.body.shortDescription || '',
        shortDescriptionI18n: { en: req.body.shortDescription || '', hi: req.body.shortDescriptionHi || '' },
        sectionType: req.body.sectionType,
        category: req.body.category,
        audience: req.body.audience,
        structuredData: req.body.structuredData || {},
        seo: cleanSeoObject(req.body.seo),
        effectiveDate: req.body.effectiveDate ? new Date(req.body.effectiveDate) : undefined,
        reviewDate: req.body.reviewDate ? new Date(req.body.reviewDate) : undefined,
        policyMismatchFlags,
        status: 'draft',
        isPublished: false,
        version: 1,
        lastSavedAt: new Date(),
        createdBy: req.user!._id,
        createdByName: req.user?.fullName || 'Admin',
        updatedBy: req.user!._id,
        updatedByName: req.user?.fullName || 'Admin',
      });
    } else {
      const wasPublished = page.isPublished && page.status === 'published';
      if (wasPublished && !req.body.autoSave) {
        // Snapshot the currently published version before saving new draft edits!
        await snapshotPageVersion({
          page,
          changeSummary: 'Pre-edit snapshot of live version',
          actorId: req.user!._id,
          actorName: req.user?.fullName || 'Admin',
          publishedById: page.publishedBy,
          publishedByName: page.publishedByName,
        });
      }

      page.title = req.body.title;
      page.titleI18n = { en: req.body.title, hi: req.body.titleHi ?? page.titleI18n?.hi ?? '' };
      page.content = plainEn || req.body.title;
      page.contentI18n = { en: plainEn || req.body.title, hi: plainHi || page.contentI18n?.hi || '' };
      page.sanitizedHtml = sanitizedHtml;
      if (req.body.contentHtmlHi !== undefined) page.sanitizedHtmlHi = sanitizedHtmlHi;
      if (req.body.shortDescription !== undefined) {
        page.shortDescription = req.body.shortDescription;
        page.shortDescriptionI18n = {
          en: req.body.shortDescription,
          hi: req.body.shortDescriptionHi ?? page.shortDescriptionI18n?.hi ?? '',
        };
      }
      if (req.body.sectionType) page.sectionType = req.body.sectionType;
      if (req.body.category) page.category = req.body.category;
      if (req.body.audience) page.audience = req.body.audience;
      if (req.body.structuredData) page.structuredData = req.body.structuredData;
      if (req.body.seo) page.seo = cleanSeoObject(req.body.seo) as any;
      if (req.body.effectiveDate) page.effectiveDate = new Date(req.body.effectiveDate);
      if (req.body.reviewDate) page.reviewDate = new Date(req.body.reviewDate);
      page.policyMismatchFlags = policyMismatchFlags;
      page.lastSavedAt = new Date();
      page.updatedBy = req.user!._id;
      page.updatedByName = req.user?.fullName || 'Admin';

      // Saving draft never auto-publishes; if edited post-approval, invalidate approval when policy says so
      if (page.status === 'approved' && settings.invalidateApprovalOnEdit) {
        page.status = 'draft';
      } else if (!wasPublished) {
        page.status = 'draft';
        page.isPublished = false;
      }

      if (!req.body.autoSave) {
        page.version = (page.version || 1) + 1;
      }
      await page.save();
    }

    if (!req.body.autoSave) {
      await snapshotPageVersion({
        page,
        changeSummary: req.body.changeSummary || 'Saved content revision',
        actorId: req.user!._id,
        actorName: req.user?.fullName || 'Admin',
      });
    }

    await recordCmsAudit({
      pageId: page._id,
      slug: page.slug,
      action: req.body.autoSave ? 'CMS_DRAFT_AUTOSAVED' : 'CMS_DRAFT_SAVED',
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      summary: `${req.body.autoSave ? 'Auto-saved' : 'Saved'} /page/${slug} (v${page.version})`,
      ipAddress: req.ip,
    });

    await publishDomainEvent({
      eventType: 'CMS_DRAFT_SAVED',
      aggregateType: 'CMSPage',
      aggregateId: String(page._id),
      payload: { slug: page.slug, version: page.version },
      targetRoles: ['super_admin', 'admin'],
    });

    return ok(res, { page, policyMismatchFlags, lastSavedAt: page.lastSavedAt }, 'Draft saved cleanly');
  })
);

// 4. CONTENT APPROVAL WORKFLOW
router.post(
  '/pages/:slug/submit-approval',
  requirePermission('cms.edit'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    const page = await CMSPage.findOne({ slug });
    if (!page) throw new AppError(404, 'CMS page not found', 'NOT_FOUND');

    page.status = 'pending_review';
    page.rejectionReason = undefined;
    await page.save();

    await CMSApproval.updateMany({ pageId: page._id, status: 'pending_review' }, { status: 'superseded' });
    const approval = await CMSApproval.create({
      approvalRef: generateRef('CMS-APR'),
      pageId: page._id,
      slug: page.slug,
      versionNumber: page.version || 1,
      submittedBy: req.user!._id,
      submittedByName: req.user?.fullName || 'Admin',
      submittedAt: new Date(),
      status: 'pending_review',
      notes: req.body?.notes || '',
    });

    await recordCmsAudit({
      pageId: page._id,
      slug,
      action: 'CMS_APPROVAL_SUBMITTED',
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      summary: `Submitted ${slug} v${page.version} for editorial review`,
      ipAddress: req.ip,
    });

    return ok(res, { page, approval }, 'Submitted for approval');
  })
);

router.post(
  '/pages/:slug/approval-decision',
  requirePermission('cms.approve'),
  validate(
    z.object({
      decision: z.enum(['approved', 'rejected']),
      rejectionReason: z.string().trim().max(300).optional(),
      notes: z.string().trim().max(300).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    const page = await CMSPage.findOne({ slug });
    if (!page) throw new AppError(404, 'CMS page not found', 'NOT_FOUND');

    const settings = await getOrCreateCmsSettings();
    const pendingApr = await CMSApproval.findOne({ pageId: page._id, status: 'pending_review' }).sort({ submittedAt: -1 });
    if (
      settings.preventSelfApproval &&
      !isSuperAdminReq(req) &&
      pendingApr &&
      String(pendingApr.submittedBy) === String(req.user!._id)
    ) {
      throw new AppError(403, 'Staff members cannot approve their own submitted content', 'SELF_APPROVAL_FORBIDDEN');
    }

    if (req.body.decision === 'rejected' && !req.body.rejectionReason?.trim()) {
      throw new AppError(400, 'Provide a rejection reason when rejecting content', 'REASON_REQUIRED');
    }

    if (pendingApr) {
      pendingApr.status = req.body.decision;
      pendingApr.reviewedBy = req.user!._id;
      pendingApr.reviewedByName = req.user?.fullName || 'Reviewer';
      pendingApr.reviewedAt = new Date();
      pendingApr.rejectionReason = req.body.rejectionReason;
      pendingApr.notes = req.body.notes;
      await pendingApr.save();
    }

    if (req.body.decision === 'approved') {
      page.status = 'approved';
      page.approvedAt = new Date();
      page.approvedBy = req.user!._id;
      page.approvedByName = req.user?.fullName || 'Reviewer';
      page.rejectionReason = undefined;
    } else {
      page.status = 'draft';
      page.rejectionReason = req.body.rejectionReason;
    }
    await page.save();

    await recordCmsAudit({
      pageId: page._id,
      slug,
      action: req.body.decision === 'approved' ? 'CMS_PAGE_APPROVED' : 'CMS_PAGE_REJECTED',
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      summary: `${req.body.decision.toUpperCase()} /page/${slug} v${page.version}`,
      ipAddress: req.ip,
    });

    return ok(res, { page, approval: pendingApr }, `Content ${req.body.decision}`);
  })
);

// 5. PUBLISH / UNPUBLISH / ARCHIVE / DELETE
router.post(
  '/pages/:slug/publish',
  requirePermission('cms.publish'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    const page = await CMSPage.findOne({ slug });
    if (!page) throw new AppError(404, 'CMS page not found', 'NOT_FOUND');

    const published = await executePublishPage({
      page,
      actorId: req.user!._id,
      actorName: req.user?.fullName || 'Publisher',
      actorRole: req.adminStaffRoleCode,
      effectiveDate: req.body?.effectiveDate ? new Date(req.body.effectiveDate) : undefined,
      changeSummary: req.body?.changeSummary || 'Published to live portals',
      ipAddress: req.ip,
    });

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'CMS_PAGE_PUBLISHED',
      resourceType: 'CMSPage',
      resourceId: `${slug}@v${published.version}`,
      req,
    });

    return ok(res, { page: published }, 'CMS page published cleanly');
  })
);

router.post(
  '/pages/:slug/unpublish',
  requirePermission('cms.unpublish'),
  validate(z.object({ reason: z.string().trim().min(3).max(300) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    const page = await CMSPage.findOne({ slug });
    if (!page) throw new AppError(404, 'CMS page not found', 'NOT_FOUND');

    page.isPublished = false;
    page.status = 'unpublished';
    page.unpublishedAt = new Date();
    page.unpublishedBy = req.user!._id;
    page.unpublishedByName = req.user?.fullName || 'Admin';
    page.unpublishReason = req.body.reason;
    await page.save();

    await recordCmsAudit({
      pageId: page._id,
      slug,
      action: 'CMS_PAGE_UNPUBLISHED',
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      actorRole: req.adminStaffRoleCode,
      summary: `Unpublished /page/${slug}: ${req.body.reason}`,
      ipAddress: req.ip,
    });

    await publishDomainEvent({
      eventType: 'CMS_PAGE_UNPUBLISHED',
      aggregateType: 'CMSPage',
      aggregateId: String(page._id),
      payload: { slug },
    });

    return ok(res, { page }, 'CMS page removed from public visibility');
  })
);

router.post(
  '/pages/:slug/archive',
  requirePermission('cms.edit'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    const page = await CMSPage.findOne({ slug });
    if (!page) throw new AppError(404, 'CMS page not found', 'NOT_FOUND');
    page.isPublished = false;
    page.status = 'archived';
    await page.save();
    await recordCmsAudit({
      pageId: page._id,
      slug,
      action: 'CMS_PAGE_ARCHIVED',
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      summary: `Archived /page/${slug}`,
      ipAddress: req.ip,
    });
    return ok(res, { page }, 'CMS page archived');
  })
);

router.delete(
  '/pages/:slug',
  requirePermission('cms.delete'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    const page = await CMSPage.findOne({ slug });
    if (!page) throw new AppError(404, 'CMS page not found', 'NOT_FOUND');
    if (page.isPublished) {
      throw new AppError(400, 'Unpublish page before deleting it', 'UNPUBLISH_REQUIRED');
    }
    await page.deleteOne();
    await recordCmsAudit({
      slug,
      action: 'CMS_PAGE_DELETED',
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      summary: `Deleted unpublished CMS page /page/${slug}`,
      ipAddress: req.ip,
    });
    return ok(res, { deleted: true });
  })
);

// 6. SECURE DRAFT PREVIEW TOKEN & PREVIEW ENDPOINT
router.post(
  '/pages/:slug/preview-token',
  requirePermission('cms.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    const page = await CMSPage.findOne({ slug }).select('_id slug').lean();
    if (!page) throw new AppError(404, 'CMS page not found', 'NOT_FOUND');
    const previewToken = jwt.sign(
      { scope: 'cms_preview', slug, actorId: String(req.user!._id) },
      env.JWT_ACCESS_SECRET,
      { expiresIn: '15m' }
    );
    return ok(res, { previewToken, expiresInMinutes: 15 });
  })
);

router.get(
  '/preview/:slug',
  requirePermission('cms.view'),
  asyncHandler(async (req, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    const page = await CMSPage.findOne({ slug }).lean();
    if (!page) throw new AppError(404, 'CMS page not found', 'NOT_FOUND');
    return ok(res, {
      slug: page.slug,
      title: page.title,
      titleI18n: page.titleI18n,
      sanitizedHtml: page.sanitizedHtml || sanitizeCmsHtml(page.content),
      sanitizedHtmlHi: page.sanitizedHtmlHi || sanitizeCmsHtml(page.contentI18n?.hi || ''),
      status: page.status,
      version: page.version,
      structuredData: page.structuredData,
      seo: page.seo,
      effectiveDate: page.effectiveDate,
      previewOnly: true,
    });
  })
);

// 7. VERSION HISTORY, COMPARE & SAFE RESTORE AS NEW DRAFT
router.get(
  '/versions',
  requirePermission('cms.view'),
  asyncHandler(async (req, res) => {
    const q: Record<string, unknown> = {};
    if (req.query.slug && req.query.slug !== 'all') q.slug = String(req.query.slug).toLowerCase();
    const items = await CMSContentVersion.find(q).sort({ createdAt: -1 }).limit(100).lean();
    return ok(res, { items });
  })
);

router.get(
  '/pages/:slug/versions/compare',
  requirePermission('cms.view'),
  asyncHandler(async (req, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    const v1Num = Number(req.query.v1);
    const v2Num = Number(req.query.v2);
    const [v1, v2] = await Promise.all([
      CMSContentVersion.findOne({ slug, versionNumber: v1Num }).lean(),
      CMSContentVersion.findOne({ slug, versionNumber: v2Num }).lean(),
    ]);
    if (!v1 || !v2) throw new AppError(404, 'One or both requested versions were not found', 'VERSION_NOT_FOUND');
    return ok(res, { v1, v2 });
  })
);

router.post(
  '/pages/:slug/versions/:versionNumber/restore',
  requirePermission('cms.manage_versions'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    const verNum = Number(req.params.versionNumber);
    const [page, targetVer] = await Promise.all([
      CMSPage.findOne({ slug }),
      CMSContentVersion.findOne({ slug, versionNumber: verNum }).lean(),
    ]);
    if (!page || !targetVer) throw new AppError(404, 'Page or version not found', 'NOT_FOUND');

    // Never overwrite live published copy directly; create a new draft version cleanly
    page.title = targetVer.title;
    page.titleI18n = { en: targetVer.title, hi: targetVer.titleHi || '' };
    page.sanitizedHtml = targetVer.sanitizedHtml || sanitizeCmsHtml(targetVer.content);
    page.sanitizedHtmlHi = targetVer.sanitizedHtmlHi || sanitizeCmsHtml(targetVer.contentHi || '');
    page.content = stripHtmlToText(page.sanitizedHtml);
    page.contentI18n = { en: page.content, hi: stripHtmlToText(page.sanitizedHtmlHi) };
    page.structuredData = targetVer.structuredData || page.structuredData;
    page.status = 'draft';
    page.isPublished = false;
    page.version = (page.version || 1) + 1;
    page.updatedBy = req.user!._id;
    page.updatedByName = req.user?.fullName || 'Admin';
    await page.save();

    const restoredVer = await snapshotPageVersion({
      page,
      changeSummary: `Restored v${verNum} as new draft v${page.version}`,
      actorId: req.user!._id,
      actorName: req.user?.fullName || 'Admin',
    });

    await recordCmsAudit({
      pageId: page._id,
      slug,
      action: 'CMS_VERSION_RESTORED',
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      summary: `Restored /page/${slug} v${verNum} into draft v${page.version}`,
      ipAddress: req.ip,
    });

    return ok(res, { page, version: restoredVer }, `Version ${verNum} restored as new draft`);
  })
);

// 8. SCHEDULED PUBLISHING
router.get(
  '/scheduled',
  requirePermission('cms.view'),
  asyncHandler(async (_req, res) => {
    await processDueScheduledPublications();
    const items = await CMSScheduledPublication.find().sort({ scheduledAt: -1 }).limit(80).lean();
    return ok(res, { items });
  })
);

router.post(
  '/pages/:slug/schedule',
  requirePermission('cms.publish'),
  validate(z.object({ scheduledAt: z.string() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    const schedDate = new Date(req.body.scheduledAt);
    if (Number.isNaN(schedDate.getTime()) || schedDate.getTime() <= Date.now()) {
      throw new AppError(400, 'Scheduled publication time must be a valid future date/time', 'INVALID_SCHEDULE_TIME');
    }
    const page = await CMSPage.findOne({ slug });
    if (!page) throw new AppError(404, 'CMS page not found', 'NOT_FOUND');

    page.scheduledAt = schedDate;
    await page.save();

    const job = await CMSScheduledPublication.create({
      jobRef: generateRef('CMS-SCH'),
      pageId: page._id,
      slug: page.slug,
      pageTitle: page.title,
      scheduledAt: schedDate,
      status: 'scheduled',
      targetVersion: (page.version || 1) + 1,
      createdBy: req.user!._id,
      createdByName: req.user?.fullName || 'Admin',
    });

    await recordCmsAudit({
      pageId: page._id,
      slug,
      action: 'CMS_PUBLISH_SCHEDULED',
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      summary: `Scheduled /page/${slug} for ${schedDate.toISOString()}`,
      ipAddress: req.ip,
    });

    return ok(res, { job, page }, 'Scheduled publication created', 201);
  })
);

router.post(
  '/scheduled/:id/cancel',
  requirePermission('cms.publish'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid schedule id', 'INVALID_ID');
    const job = await CMSScheduledPublication.findById(id);
    if (!job) throw new AppError(404, 'Scheduled job not found', 'NOT_FOUND');
    if (job.status !== 'scheduled') throw new AppError(400, 'Only pending scheduled jobs can be cancelled', 'INVALID_STATE');
    job.status = 'cancelled';
    await job.save();
    await CMSPage.findByIdAndUpdate(job.pageId, { $unset: { scheduledAt: 1 } });

    await recordCmsAudit({
      pageId: job.pageId,
      slug: job.slug,
      action: 'CMS_SCHEDULE_CANCELLED',
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      summary: `Cancelled scheduled publish ${job.jobRef} for /page/${job.slug}`,
      ipAddress: req.ip,
    });

    return ok(res, { job }, 'Scheduled publication cancelled');
  })
);

router.post(
  '/scheduled/process-due',
  requirePermission('cms.publish'),
  asyncHandler(async (_req, res) => {
    const processed = await processDueScheduledPublications();
    return ok(res, { processed });
  })
);

// 9. COMPLETE FAQ MANAGEMENT
router.get(
  '/faqs',
  requirePermission('cms.view'),
  asyncHandler(async (req, res) => {
    const q: Record<string, unknown> = {};
    if (req.query.category && req.query.category !== 'all') q.category = String(req.query.category);
    if (req.query.audience && req.query.audience !== 'all') q.audience = String(req.query.audience);
    if (req.query.search) {
      const s = String(req.query.search).trim();
      q.$or = [{ question: { $regex: s, $options: 'i' } }, { answer: { $regex: s, $options: 'i' } }];
    }
    const items = await FAQ.find(q).sort({ displayOrder: 1, createdAt: -1 }).lean();
    return ok(res, { items });
  })
);

const faqPayloadSchema = z.object({
  question: z.string().trim().min(3).max(300),
  questionHi: z.string().trim().max(300).optional(),
  answerHtml: z.string().trim().min(3),
  answerHtmlHi: z.string().optional(),
  category: z.string().trim().default('General'),
  audience: z.enum(['all', 'customer', 'retailer', 'wholesaler', 'business_buyer']).default('all'),
  displayOrder: z.number().int().min(0).default(1),
  isActive: z.boolean().default(true),
  isPublished: z.boolean().default(true),
});

router.post(
  '/faqs',
  requirePermission('cms.create'),
  validate(faqPayloadSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const cleanHtml = sanitizeCmsHtml(req.body.answerHtml);
    const cleanHtmlHi = req.body.answerHtmlHi ? sanitizeCmsHtml(req.body.answerHtmlHi) : '';
    const faq = await FAQ.create({
      question: req.body.question,
      questionI18n: { en: req.body.question, hi: req.body.questionHi || '' },
      answer: stripHtmlToText(cleanHtml),
      answerI18n: { en: stripHtmlToText(cleanHtml), hi: stripHtmlToText(cleanHtmlHi) },
      answerHtml: cleanHtml,
      answerHtmlHi: cleanHtmlHi,
      category: req.body.category,
      audience: req.body.audience,
      displayOrder: req.body.displayOrder,
      isActive: req.body.isActive,
      isPublished: req.body.isPublished,
      status: req.body.isPublished ? 'published' : 'draft',
      updatedBy: req.user!._id,
      publishedAt: req.body.isPublished ? new Date() : undefined,
    });
    return ok(res, { faq }, 'FAQ saved', 201);
  })
);

router.patch(
  '/faqs/:id',
  requirePermission('cms.edit'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid FAQ id', 'INVALID_ID');
    const faq = await FAQ.findById(id);
    if (!faq) throw new AppError(404, 'FAQ not found', 'NOT_FOUND');

    if (req.body.question) {
      faq.question = req.body.question;
      faq.questionI18n = { en: req.body.question, hi: req.body.questionHi ?? faq.questionI18n?.hi ?? '' };
    }
    if (req.body.answerHtml) {
      const clean = sanitizeCmsHtml(req.body.answerHtml);
      faq.answerHtml = clean;
      faq.answer = stripHtmlToText(clean);
      faq.answerI18n = { en: faq.answer, hi: faq.answerI18n?.hi || '' };
    }
    if (req.body.answerHtmlHi !== undefined) {
      const cleanHi = sanitizeCmsHtml(req.body.answerHtmlHi);
      faq.answerHtmlHi = cleanHi;
      faq.answerI18n = { en: faq.answer, hi: stripHtmlToText(cleanHi) };
    }
    if (req.body.category) faq.category = req.body.category;
    if (req.body.audience) faq.audience = req.body.audience;
    if (typeof req.body.displayOrder === 'number') faq.displayOrder = req.body.displayOrder;
    if (typeof req.body.isActive === 'boolean') faq.isActive = req.body.isActive;
    if (typeof req.body.isPublished === 'boolean') {
      faq.isPublished = req.body.isPublished;
      faq.status = req.body.isPublished ? 'published' : 'draft';
      if (req.body.isPublished) faq.publishedAt = new Date();
    }
    faq.updatedBy = req.user!._id;
    await faq.save();

    return ok(res, { faq }, 'FAQ updated');
  })
);

router.post(
  '/faqs/publish-all',
  requirePermission('cms.publish'),
  asyncHandler(async (_req, res) => {
    const result = await FAQ.updateMany(
      { isActive: { $ne: false }, status: { $ne: 'archived' } },
      { $set: { isPublished: true, status: 'published', publishedAt: new Date() } }
    );
    await publishDomainEvent({ eventType: 'CMS_FAQ_PUBLISHED', aggregateType: 'FAQ', aggregateId: 'all', payload: { count: result.modifiedCount } });
    return ok(res, { publishedCount: result.modifiedCount }, 'FAQs published');
  })
);

router.delete(
  '/faqs/:id',
  requirePermission('cms.delete'),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid FAQ id', 'INVALID_ID');
    await FAQ.findByIdAndDelete(id);
    return ok(res, { deleted: true });
  })
);

// 10. MEDIA LIBRARY (Authenticated upload, real magic-byte check, safe delete guard)
router.get(
  '/media',
  requirePermission('cms.view'),
  asyncHandler(async (req, res) => {
    const q: Record<string, unknown> = {};
    if (req.query.mimeType && req.query.mimeType !== 'all') q.mimeType = String(req.query.mimeType);
    if (req.query.search) {
      const s = String(req.query.search).trim();
      q.$or = [{ originalName: { $regex: s, $options: 'i' } }, { altText: { $regex: s, $options: 'i' } }];
    }
    const items = await CMSMedia.find(q).sort({ createdAt: -1 }).limit(100).lean();
    return ok(res, { items });
  })
);

router.post(
  '/media/upload',
  requirePermission('cms.manage_media'),
  mediaUpload.single('file'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!req.file) throw new AppError(400, 'Image file required (field name: file)', 'MISSING_FILE');
    const settings = await getOrCreateCmsSettings();
    const asset = await storeCmsMediaAsset({
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      altText: req.body?.altText,
      altTextHi: req.body?.altTextHi,
      folder: req.body?.folder || 'cms',
      actorId: req.user!._id,
      actorName: req.user?.fullName || 'Admin',
      maxMb: settings.maxMediaUploadMb || 5,
    });
    await recordCmsAudit({
      action: 'CMS_MEDIA_UPLOADED',
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      summary: `Uploaded media ${asset.mediaRef} (${asset.mimeType}, ${asset.sizeBytes} bytes)`,
      ipAddress: req.ip,
    });
    return ok(res, { asset }, 'Media uploaded cleanly', 201);
  })
);

router.patch(
  '/media/:id',
  requirePermission('cms.manage_media'),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid media id', 'INVALID_ID');
    const asset = await CMSMedia.findByIdAndUpdate(
      id,
      {
        ...(req.body.altText !== undefined ? { altText: String(req.body.altText) } : {}),
        ...(req.body.altTextHi !== undefined ? { altTextHi: String(req.body.altTextHi) } : {}),
        ...(req.body.folder !== undefined ? { folder: String(req.body.folder) } : {}),
      },
      { new: true }
    );
    if (!asset) throw new AppError(404, 'Media asset not found', 'NOT_FOUND');
    return ok(res, { asset }, 'Media metadata updated');
  })
);

router.delete(
  '/media/:id',
  requirePermission('cms.manage_media'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid media id', 'INVALID_ID');
    const asset = await CMSMedia.findById(id);
    if (!asset) throw new AppError(404, 'Media asset not found', 'NOT_FOUND');

    const referencedByPublished = await CMSPage.findOne({
      isPublished: true,
      $or: [
        { sanitizedHtml: { $regex: asset.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') } },
        { 'seo.ogImageUrl': asset.url },
      ],
    })
      .select('slug')
      .lean();

    if (referencedByPublished) {
      throw new AppError(
        409,
        `Cannot delete media asset while referenced by published page "/page/${referencedByPublished.slug}"`,
        'MEDIA_IN_USE'
      );
    }

    if (asset.storageType === 'local' && asset.localKey) {
      await fs.unlink(path.join(CMS_MEDIA_STORAGE_DIR, path.basename(asset.localKey))).catch(() => undefined);
    }
    await asset.deleteOne();
    await recordCmsAudit({
      action: 'CMS_MEDIA_DELETED',
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      summary: `Deleted unused media asset ${asset.mediaRef}`,
      ipAddress: req.ip,
    });
    return ok(res, { deleted: true });
  })
);

// 11. CMS SETTINGS & AUDIT LOGS
router.get(
  '/settings',
  requirePermission('cms.view'),
  asyncHandler(async (_req, res) => {
    const settings = await getOrCreateCmsSettings();
    return ok(res, { settings });
  })
);

router.put(
  '/settings',
  requirePermission('cms.manage_settings'),
  validate(
    z.object({
      requireApprovalBeforePublish: z.boolean().optional(),
      preventSelfApproval: z.boolean().optional(),
      invalidateApprovalOnEdit: z.boolean().optional(),
      enableScheduledWorker: z.boolean().optional(),
      autoDraftIntervalSeconds: z.number().int().min(5).max(300).optional(),
      maxMediaUploadMb: z.number().int().min(1).max(20).optional(),
      reviewReminderDays: z.number().int().min(30).max(730).optional(),
      defaultTimezone: z.string().min(2).max(60).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const settings = await getOrCreateCmsSettings();
    Object.assign(settings, req.body, {
      updatedBy: req.user?._id,
      updatedByName: req.user?.fullName || 'Admin',
    });
    await settings.save();
    await recordCmsAudit({
      action: 'CMS_SETTINGS_UPDATED',
      actorId: req.user!._id,
      actorName: req.user?.fullName,
      summary: 'Updated CMS workflow and media policy settings',
      ipAddress: req.ip,
    });
    return ok(res, { settings }, 'CMS settings saved');
  })
);

router.get(
  '/audit-logs',
  requirePermission('cms.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const q: Record<string, unknown> = {};
    if (req.query.slug && req.query.slug !== 'all') q.slug = String(req.query.slug).toLowerCase();
    const [items, total] = await Promise.all([
      CMSAuditLog.find(q).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      CMSAuditLog.countDocuments(q),
    ]);
    return ok(res, { items, total, page, limit });
  })
);

export default router;
