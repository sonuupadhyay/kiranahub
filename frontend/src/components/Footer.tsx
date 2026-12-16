import React from 'react';
import { Link } from 'react-router-dom';

export function Footer() {
  return (
    <footer data-rh-glow="panel" className="rh-footer-fade text-slate-700 mt-10">
      <div className="rh-footer-top-glow" />
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
        <div>
          <Link to="/" className="inline-block mb-3 group" aria-label="RashanHub Home">
            <img
              src="/images/rashanhub-logo.png?v=3d"
              alt="RashanHub"
              className="h-20 sm:h-24 w-auto object-contain drop-shadow-[0_8px_16px_rgba(14,116,144,0.2)] group-hover:scale-[1.04] group-hover:-translate-y-0.5 transition-all duration-300"
            />
          </Link>
          <p className="text-xs font-black text-blue-700 mb-2">Retail. Wholesale. Credit. All in One.</p>
          <p className="text-xs text-slate-600 leading-relaxed">
            Bhopal&apos;s unified B2C + B2B Grocery Commerce &amp; Digital Credit Ecosystem connecting households, local
            Kiranas, business buyers, and wholesale distributors.
          </p>
        </div>

        <div>
          <h4 className="text-xs font-black uppercase tracking-wider text-slate-900 mb-3">Marketplace</h4>
          <ul className="space-y-2 text-xs text-slate-600">
            <li><Link to="/marketplace" className="hover:text-blue-700 font-medium">B2C Kirana Grocery</Link></li>
            <li><Link to="/b2b" className="hover:text-blue-700 font-medium">B2B Wholesale &amp; Bulk</Link></li>
            <li><Link to="/page/how-it-works" className="hover:text-blue-700 font-medium">How It Works</Link></li>
            <li><Link to="/page/become-seller" className="hover:text-blue-700 font-medium">Become a Retail Seller</Link></li>
            <li><Link to="/page/become-wholesaler" className="hover:text-blue-700 font-medium">Become a Wholesaler</Link></li>
          </ul>
        </div>

        <div>
          <h4 className="text-xs font-black uppercase tracking-wider text-slate-900 mb-3">Legal &amp; Disclosures</h4>
          <ul className="space-y-2 text-xs text-slate-600">
            <li><Link to="/page/terms" className="hover:text-blue-700 font-medium">Terms &amp; Conditions</Link></li>
            <li><Link to="/page/privacy" className="hover:text-blue-700 font-medium">Privacy Policy</Link></li>
            <li><Link to="/page/refund-policy" className="hover:text-blue-700 font-medium">Refund &amp; Cancellation Policy</Link></li>
            <li><Link to="/page/shipping-policy" className="hover:text-blue-700 font-medium">Shipping &amp; Delivery Policy</Link></li>
            <li><Link to="/page/credit-terms" className="hover:text-blue-700 font-medium">Credit Terms &amp; Disclosures</Link></li>
            <li><Link to="/page/grievance-redressal" className="hover:text-blue-700 font-medium">Grievance Redressal</Link></li>
          </ul>
        </div>

        <div>
          <h4 className="text-xs font-black uppercase tracking-wider text-slate-900 mb-3">Launch Region</h4>
          <p className="text-xs text-slate-600">
            Bhopal, Madhya Pradesh (462001, 462011, 462016, 462023, 462026, 462030)
          </p>
          <ul className="space-y-2 text-xs text-slate-600 mt-3">
            <li><Link to="/page/about-us" className="hover:text-blue-700 font-medium">About Us</Link></li>
            <li><Link to="/page/contact-us" className="hover:text-blue-700 font-medium">Contact Us</Link></li>
            <li><Link to="/faq" className="hover:text-blue-700 font-medium">FAQ</Link></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-sky-200/60 py-4 px-4 text-center text-[11px] text-slate-600">
        © {new Date().getFullYear()} RashanHub Commerce Platform. Technology Marketplace &amp; LSP Architecture — Regulated lending provided solely via licensed lending partners.
      </div>
    </footer>
  );
}
