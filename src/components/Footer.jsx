import React, { useState } from "react";
import { Link } from "react-router";
import toast from "react-hot-toast";
import { submitSubscriberToMongo } from "../services/api";
import { useLocalization } from "../i18n/LocalizationContext";

const Footer = () => {
  const { t, lang } = useLocalization();
  const [subEmail, setSubEmail] = useState("");

  async function handleSubscribe(e) {
    e.preventDefault();
    if (!subEmail.trim()) return;
    try {
      await submitSubscriberToMongo(subEmail.trim().toLowerCase());
    } catch {
      // ignore offline
    }
    setSubEmail("");
    toast.success(
      t(
        "footer.subscribedToast",
        "Subscribed to UOMO Object Edit updates! Use code WELCOME10 for 10% OFF."
      )
    );
  }

  return (
    <footer className="bg-[#101e19] text-[#f8f4e7] pt-12 pb-24 lg:py-14 px-5 sm:px-8 lg:px-16">
      <div className="max-w-[1440px] mx-auto grid grid-cols-1 md:grid-cols-12 gap-10 pb-10 border-b border-[#34463b]">
        {/* Brand Statement & Newsletter */}
        <div className="md:col-span-5 space-y-4">
          <Link
            to="/"
            aria-label="UOMO Home"
            className="v5-wordmark text-[36px] sm:text-[42px] text-[#f8f4e7] inline-block"
          >
            UOM<span className="text-[#df4757]">O</span>
          </Link>
          <p className="text-xs sm:text-[13px] text-[#b4c4b9] max-w-sm leading-relaxed">
            {t(
              "footer.tagline",
              "Objects of character. Stories worth keeping. Curated footwear, couture silhouettes, leather goods, and precision timepieces with transparent USD pricing."
            )}
          </p>

          <form
            onSubmit={handleSubscribe}
            className="max-w-sm pt-2 flex items-center gap-2"
          >
            <input
              type="email"
              required
              value={subEmail}
              onChange={(e) => setSubEmail(e.target.value)}
              aria-label="Email address for newsletter"
              placeholder={t("footer.emailPlaceholder", "Enter email for new drops...")}
              className="flex-1 min-h-[42px] px-4 rounded-full bg-[#192c25] border border-[#385245] text-xs text-white placeholder:text-[#8fa597] outline-none focus:border-[#d8fb77]"
            />
            <button
              type="submit"
              className="min-h-[42px] px-5 rounded-full bg-[#d8fb77] hover:bg-[#e4fa9c] text-[#0b3326] text-[10px] font-extrabold uppercase tracking-[0.14em] cursor-pointer transition-colors"
            >
              {t("footer.join", "Join")}
            </button>
          </form>
        </div>

        {/* Explore Column */}
        <div className="md:col-span-3 space-y-2.5 text-xs">
          <div className="v5-micro text-[#b3d6bd] mb-3">
            {t("footer.explore", "Explore")}
          </div>
          <ul className="space-y-2 text-[#d7e2da]">
            <li>
              <Link to="/shop" className="hover:text-[#d8fb77] transition-colors">
                {t("nav.shop", "The Collected Edit (Shop All)")}
              </Link>
            </li>
            <li>
              <Link
                to="/shop?category=mens-shoes"
                className="hover:text-[#d8fb77] transition-colors"
              >
                {t("nav.footwear", "Sneaker & Footwear Drops")}
              </Link>
            </li>
            <li>
              <Link
                to="/category/women"
                className="hover:text-[#d8fb77] transition-colors"
              >
                {t("dept.women", "Women's Collection")}
              </Link>
            </li>
            <li>
              <Link
                to="/category/men"
                className="hover:text-[#d8fb77] transition-colors"
              >
                {t("dept.men", "Men's Wardrobe")}
              </Link>
            </li>
            <li>
              <Link
                to="/discounts"
                className="hover:text-[#d8fb77] transition-colors"
              >
                {t("nav.allDiscounts", "Seasonal Markdowns")}
              </Link>
            </li>
          </ul>
        </div>

        {/* Client Services Column (Zero Public /admin Link) */}
        <div className="md:col-span-4 space-y-2.5 text-xs">
          <div className="v5-micro text-[#b3d6bd] mb-3">
            {t("footer.clientCare", "Client Space & Policies")}
          </div>
          <ul className="space-y-2 text-[#d7e2da]">
            <li>
              <Link to="/profile" className="hover:text-[#d8fb77] transition-colors">
                {t("nav.myAccount", "Your Private Space (Orders & Returns)")}
              </Link>
            </li>
            <li>
              <Link to="/wishlist" className="hover:text-[#d8fb77] transition-colors">
                {t("nav.wishlist", "Saved Pieces")}
              </Link>
            </li>
            <li>
              <Link to="/cart" className="hover:text-[#d8fb77] transition-colors">
                {t("nav.cart", "Shopping Bag")}
              </Link>
            </li>
            <li>
              <Link to="/contact" className="hover:text-[#d8fb77] transition-colors">
                {t("nav.contact", "Client Concierge & Contact")}
              </Link>
            </li>
            <li>
              <Link to="/faq" className="hover:text-[#d8fb77] transition-colors">
                {t("nav.faq", "30-Day Returns & Shipping FAQ")}
              </Link>
            </li>
          </ul>
        </div>
      </div>

      <div className="max-w-[1440px] mx-auto pt-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-[10px] uppercase tracking-[0.12em] text-[#9fb2a5]">
        <span>© 2026 UOMO · CURATED OBJECTS &amp; COMMERCE</span>
        <span>
          {lang === "bn" ? "ভাষা: বাংলা" : "LOCALE: ENGLISH"} &nbsp;·&nbsp; CURRENCY: $ USD &nbsp;·&nbsp; COMPLIMENTARY $100+ DELIVERY
        </span>
      </div>
    </footer>
  );
};

export default Footer;
