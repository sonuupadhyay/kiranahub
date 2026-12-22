import React from 'react';
import { Link } from 'react-router-dom';
import { useLanguage } from '../hooks/useLanguage';
import { CURRENT_PORTAL } from '../utils/portal';

export function Footer() {
  const { t, isHindi } = useLanguage();
  const isCustomerPortal = CURRENT_PORTAL === 'customer';
  return (
    <footer data-rh-glow="panel" className="rh-footer-fade text-slate-700 mt-10">
      <div className="rh-footer-top-glow" />
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
        <div>
          <Link to="/" className="inline-block mb-3 group" aria-label={t('common:brand.name')}>
            <img
              src="/images/rashanhub-logo.png?v=3d"
              alt={t('common:brand.name')}
              className="h-20 sm:h-24 w-auto object-contain drop-shadow-[0_8px_16px_rgba(14,116,144,0.2)] group-hover:scale-[1.04] group-hover:-translate-y-0.5 transition-all duration-300"
            />
          </Link>
          <p className="text-xs font-black text-blue-700 mb-2">
            {isCustomerPortal
              ? isHindi
                ? 'ताज़ा किराना • तेज़ डिलीवरी'
                : 'Fresh Groceries. Fast Delivery.'
              : t('common:brand.tagline')}
          </p>
          <p className="text-xs text-slate-600 leading-relaxed">
            {isCustomerPortal
              ? isHindi
                ? 'भोपाल के पिनकोड में भरोसेमंद नज़दीकी किराना दुकानों से 18 मिनट में ताज़ा राशन और डिजिटल खाता डिलीवरी।'
                : 'Hyperlocal neighborhood kirana grocery delivery across Bhopal pincodes with transparent digital billing and Digital Khata.'
              : t('common:footer.description')}
          </p>
        </div>

        <div>
          <h4 className="text-xs font-black uppercase tracking-wider text-slate-900 mb-3">
            {t('common:footer.marketplace')}
          </h4>
          <ul className="space-y-2 text-xs text-slate-600">
            <li>
              <Link to="/marketplace" className="hover:text-blue-700 font-medium">
                {isCustomerPortal
                  ? isHindi
                    ? 'किराना एवं दैनिक आवश्यकताएँ'
                    : 'Browse Daily Groceries'
                  : t('common:footer.b2cShopping')}
              </Link>
            </li>
            {isCustomerPortal && (
              <>
                <li><Link to="/categories" className="hover:text-blue-700 font-medium">{isHindi ? 'सभी श्रेणियाँ' : 'All Categories'}</Link></li>
                <li><Link to="/stores" className="hover:text-blue-700 font-medium">{isHindi ? 'नज़दीकी किराना स्टोर' : 'Nearby Kirana Stores'}</Link></li>
                <li><Link to="/cart" className="hover:text-blue-700 font-medium">{isHindi ? 'शॉपिंग कार्ट' : 'Shopping Cart'}</Link></li>
                <li><Link to="/track-order" className="hover:text-blue-700 font-medium">{isHindi ? 'ऑर्डर ट्रैक करें' : 'Track Order'}</Link></li>
              </>
            )}
            {!isCustomerPortal && (
              <li>
                <Link to="/b2b" className="hover:text-blue-700 font-medium">
                  {t('common:footer.b2bWholesale')}
                </Link>
              </li>
            )}
            <li><Link to="/page/how-it-works" className="hover:text-blue-700 font-medium">{isHindi ? 'यह कैसे काम करता है' : 'How It Works'}</Link></li>
            <li><Link to="/page/become-seller" className="hover:text-blue-700 font-medium">{isHindi ? 'रिटेल विक्रेता बनें' : 'Become a Retail Seller'}</Link></li>
            {!isCustomerPortal && (
              <li>
                <Link to="/page/become-wholesaler" className="hover:text-blue-700 font-medium">
                  {t('common:footer.verifiedSellers')}
                </Link>
              </li>
            )}
          </ul>
        </div>

        <div>
          <h4 className="text-xs font-black uppercase tracking-wider text-slate-900 mb-3">
            {t('common:footer.legal')}
          </h4>
          <ul className="space-y-2 text-xs text-slate-600">
            <li><Link to="/page/terms" className="hover:text-blue-700 font-medium">{t('common:footer.terms')}</Link></li>
            <li><Link to="/page/privacy" className="hover:text-blue-700 font-medium">{t('common:footer.privacy')}</Link></li>
            <li><Link to="/page/refund-policy" className="hover:text-blue-700 font-medium">{t('common:footer.refundPolicy')}</Link></li>
            <li><Link to="/page/cancellation-policy" className="hover:text-blue-700 font-medium">{isHindi ? 'ऑर्डर रद्दीकरण नीति' : 'Cancellation Policy'}</Link></li>
            <li><Link to="/page/customer-credit-info" className="hover:text-blue-700 font-medium">{isHindi ? 'ग्राहक क्रेडिट जानकारी' : 'Customer Credit Information'}</Link></li>
            <li><Link to="/page/retailer-terms" className="hover:text-blue-700 font-medium">{isHindi ? 'रिटेलर नियम व शर्तें' : 'Retailer Terms'}</Link></li>
            <li><Link to="/page/wholesaler-terms" className="hover:text-blue-700 font-medium">{isHindi ? 'होलसेलर नियम व शर्तें' : 'Wholesaler Terms'}</Link></li>
            <li><Link to="/page/lender-disclosures" className="hover:text-blue-700 font-medium">{isHindi ? 'ऋणदाता प्रकटीकरण' : 'Lender Disclosures'}</Link></li>
            <li><Link to="/page/shipping-policy" className="hover:text-blue-700 font-medium">{isHindi ? 'शिपिंग और डिलीवरी नीति' : 'Shipping & Delivery Policy'}</Link></li>
            <li><Link to="/page/credit-terms" className="hover:text-blue-700 font-medium">{t('common:footer.kfsDisclosures')}</Link></li>
            <li><Link to="/page/grievance-redressal" className="hover:text-blue-700 font-medium">{isHindi ? 'शिकायत निवारण' : 'Grievance Redressal'}</Link></li>
          </ul>
        </div>

        <div>
          <h4 className="text-xs font-black uppercase tracking-wider text-slate-900 mb-3">
            {t('common:footer.launchRegion')}
          </h4>
          <p className="text-xs text-slate-600">{t('common:footer.regionInfo')}</p>
          <ul className="space-y-2 text-xs text-slate-600 mt-3">
            <li><Link to="/page/about-us" className="hover:text-blue-700 font-medium">{t('common:footer.aboutPlatform')}</Link></li>
            <li><Link to="/page/contact-us" className="hover:text-blue-700 font-medium">{t('common:footer.supportContact')}</Link></li>
            <li><Link to="/faq" className="hover:text-blue-700 font-medium">{t('common:footer.helpFaqs')}</Link></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-sky-200/60 py-4 px-4 text-center text-[11px] text-slate-600">
        {t('common:footer.copyright', { year: new Date().getFullYear() })}
      </div>
    </footer>
  );
}
