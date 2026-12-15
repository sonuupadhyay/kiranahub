import React from 'react';
import { Link } from 'react-router-dom';

export function Footer() {
  return (
    <footer className="bg-slate-900 text-slate-300 mt-16 border-t border-slate-800">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
        <div>
          <Link to="/" className="inline-block mb-3 group" aria-label="RashanHub Home">
            <img
              src="/images/rashanhub-logo.png?v=3d"
              alt="RashanHub"
              className="h-20 sm:h-24 w-auto object-contain drop-shadow-[0_10px_20px_rgba(0,0,0,0.65)] group-hover:scale-[1.04] group-hover:-translate-y-0.5 transition-all duration-300"
            />
          </Link>
          <p className="text-xs font-semibold text-[#F8CB46] mb-2">Retail. Wholesale. Credit. All in One.</p>
          <p className="text-xs text-slate-400 leading-relaxed">
            Bhopal&apos;s unified B2C + B2B Grocery Commerce & Digital Credit Ecosystem connecting households, local
            Kiranas, business buyers, and wholesale distributors.
          </p>
        </div>

        <div>
          <h4 className="text-xs font-bold uppercase tracking-wider text-white mb-3">Marketplace</h4>
          <ul className="space-y-2 text-xs">
            <li><Link to="/marketplace" className="hover:text-white">B2C Kirana Grocery</Link></li>
            <li><Link to="/b2b" className="hover:text-white">B2B Wholesale & Bulk</Link></li>
            <li><Link to="/page/how-it-works" className="hover:text-white">How It Works</Link></li>
            <li><Link to="/page/become-seller" className="hover:text-white">Become a Retail Seller</Link></li>
            <li><Link to="/page/become-wholesaler" className="hover:text-white">Become a Wholesaler</Link></li>
          </ul>
        </div>

        <div>
          <h4 className="text-xs font-bold uppercase tracking-wider text-white mb-3">Legal & Disclosures</h4>
          <ul className="space-y-2 text-xs">
            <li><Link to="/page/terms" className="hover:text-white">Terms & Conditions</Link></li>
            <li><Link to="/page/privacy" className="hover:text-white">Privacy Policy</Link></li>
            <li><Link to="/page/refund-policy" className="hover:text-white">Refund & Cancellation Policy</Link></li>
            <li><Link to="/page/shipping-policy" className="hover:text-white">Shipping & Delivery Policy</Link></li>
            <li><Link to="/page/credit-terms" className="hover:text-white">Credit Terms & Disclosures</Link></li>
            <li><Link to="/page/grievance-redressal" className="hover:text-white">Grievance Redressal</Link></li>
          </ul>
        </div>

        <div>
          <h4 className="text-xs font-bold uppercase tracking-wider text-white mb-3">Launch Region</h4>
          <p className="text-xs text-slate-400">
            Bhopal, Madhya Pradesh (462001, 462011, 462016, 462023, 462026, 462030)
          </p>
          <ul className="space-y-2 text-xs mt-3">
            <li><Link to="/page/about-us" className="hover:text-white">About Us</Link></li>
            <li><Link to="/page/contact-us" className="hover:text-white">Contact Us</Link></li>
            <li><Link to="/faq" className="hover:text-white">FAQ</Link></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-slate-800 py-4 px-4 text-center text-[11px] text-slate-500">
        © {new Date().getFullYear()} RashanHub Commerce Platform. Technology Marketplace &amp; LSP Architecture — Regulated lending provided solely via licensed lending partners.
      </div>
    </footer>
  );
}
