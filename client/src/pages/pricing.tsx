import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useAuth, useSubscription } from "@/hooks/use-auth";
import { useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { Check, Crown, Gift, Mic, Video, X, HeartHandshake } from "lucide-react";
import StripeCheckoutButton from "@/components/StripeCheckoutButton";
import { PublicFooter, PublicHeader } from "@/components/PublicChrome";
import { PREMIUM_PRICE_MONTHLY, PREMIUM_PRICE_ANNUAL, VIDEO_UPGRADE_PRICE, GIFT_PRICE_1_MONTH, GIFT_PRICE_6_MONTHS, GIFT_PRICE_12_MONTHS } from "@shared/schema";

const FEATURES_FREE = [
  "5 voice recordings per month",
  "AI transcription",
  "Timeline organization",
  "Sharing & comments",
  "500 MB storage",
  "Family spaces",
];

const FEATURES_PREMIUM = [
  "Everything in Free",
  "Unlimited recordings",
  "5 GB storage",
  "Priority AI processing",
  "Narrative & memoir export",
  "Advanced AI analysis",
  "Annual billing option",
];

const ANNUAL_SAVINGS = Math.round((1 - PREMIUM_PRICE_ANNUAL / (PREMIUM_PRICE_MONTHLY * 12)) * 100);

const GIFT_OPTIONS = [
  { months: 1, price: GIFT_PRICE_1_MONTH, label: "1 Month", description: "A perfect introduction" },
  { months: 6, price: GIFT_PRICE_6_MONTHS, label: "6 Months", description: "Half a year of memories", popular: true },
  { months: 12, price: GIFT_PRICE_12_MONTHS, label: "12 Months", description: "A full year of stories" },
];

type CheckoutMode = "none" | "premium-monthly" | "premium-annual" | "gift";

export default function Pricing() {
  const { user, isPremium } = useAuth();
  const { data: subscription } = useSubscription();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [billingCycle, setBillingCycle] = useState<"monthly" | "annual">("monthly");
  const [selectedGiftMonths, setSelectedGiftMonths] = useState<1 | 6 | 12>(6);
  const [recipientEmail, setRecipientEmail] = useState("");
  const [giftPurchased, setGiftPurchased] = useState<{ code: string; months: number } | null>(null);

  const [checkoutMode, setCheckoutMode] = useState<CheckoutMode>("none");

  const isCheckingOutPremium = checkoutMode === "premium-monthly" || checkoutMode === "premium-annual";
  const isCheckingOutGift = checkoutMode === "gift";

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get("session_id");
    if (params.get("stripe") !== "success" || !sessionId) return;
    fetch(`/api/stripe/checkout-session/${encodeURIComponent(sessionId)}`)
      .then((response) => response.json().then((data) => ({ response, data })))
      .then(({ response, data }) => {
        if (!response.ok || !data.paid) throw new Error(data.message || "Stripe payment was not completed");
        queryClient.invalidateQueries({ queryKey: ["/api/subscription"] });
        queryClient.invalidateQueries({ queryKey: ["/api/auth/user"] });
        queryClient.invalidateQueries({ queryKey: ["/api/billing/history"] });
        if (data.giftCode) {
          setGiftPurchased({ code: data.giftCode, months: data.giftMonths });
          setCheckoutMode("gift");
          toast({ title: "Gift purchased", description: "Your gift code is ready to share and saved in your billing history." });
        } else {
          toast({ title: "Payment received", description: "Your HearMeOut access is now active." });
        }
        window.history.replaceState({}, "", "/pricing");
      })
      .catch(() => toast({ title: "Payment is still processing", description: "Your access will update when Stripe confirms the payment." }));
  }, [queryClient, toast]);

  const giftPrice = selectedGiftMonths === 1 ? GIFT_PRICE_1_MONTH : selectedGiftMonths === 6 ? GIFT_PRICE_6_MONTHS : GIFT_PRICE_12_MONTHS;

  const startPremiumCheckout = () => {
    setCheckoutMode(billingCycle === "annual" ? "premium-annual" : "premium-monthly");
  };

  const startGiftCheckout = () => {
    setCheckoutMode("gift");
  };

  const cancelCheckout = () => setCheckoutMode("none");

  return (
    <div className="public-site min-h-screen">
      <PublicHeader />
      <main className="public-centered-page">
      <div className="max-w-4xl mx-auto space-y-10">
        <div className="text-center space-y-3">
          <p className="public-kicker">Plans & pricing</p>
          <h1 className="public-display text-4xl sm:text-5xl" data-testid="text-pricing-heading">Plans that make room for every story</h1>
          <p className="text-[var(--public-soft-ink)] text-lg">
            Start free and upgrade when you're ready — or give the gift of memories.
          </p>
        </div>

        <div className="flex justify-center mb-6">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-muted">
            <button
              onClick={() => { setBillingCycle("monthly"); if (isCheckingOutPremium) cancelCheckout(); }}
              className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
                billingCycle === "monthly" ? "bg-background shadow-sm" : "text-muted-foreground"
              }`}
              data-testid="button-billing-monthly"
            >
              Monthly
            </button>
            <button
              onClick={() => { setBillingCycle("annual"); if (isCheckingOutPremium) cancelCheckout(); }}
              className={`flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium transition-colors ${
                billingCycle === "annual" ? "bg-background shadow-sm" : "text-muted-foreground"
              }`}
              data-testid="button-billing-annual"
            >
              Annual
              {ANNUAL_SAVINGS > 0 && (
                <Badge className="bg-green-100 text-green-700 border-green-200 text-xs">
                  Save {ANNUAL_SAVINGS}%
                </Badge>
              )}
            </button>
          </div>
        </div>

        <div className="grid md:grid-cols-2 gap-6">
          <Card data-testid="card-plan-free">
            <CardHeader>
              <div className="flex items-center gap-2 mb-2">
                <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center">
                  <Mic className="w-5 h-5 text-primary" />
                </div>
                <div>
                  <CardTitle>Free</CardTitle>
                  <CardDescription>For casual storytellers</CardDescription>
                </div>
              </div>
              <div className="mt-2">
                <span className="text-3xl font-bold">$0</span>
                <span className="text-muted-foreground">/month</span>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <ul className="space-y-2">
                {FEATURES_FREE.map((f) => (
                  <li key={f} className="flex items-center gap-2 text-sm">
                    <Check className="w-4 h-4 text-primary shrink-0" />
                    {f}
                  </li>
                ))}
              </ul>
              {!user ? (
                <Link href="/auth?mode=register">
                  <Button variant="outline" className="w-full public-outline" data-testid="button-free-signup">
                    Get Started Free
                  </Button>
                </Link>
              ) : !isPremium ? (
                <Button variant="outline" className="w-full" disabled data-testid="button-current-plan">
                  Current Plan
                </Button>
              ) : (
                <Button variant="outline" className="w-full" disabled>
                  Free Plan
                </Button>
              )}
            </CardContent>
          </Card>

          <Card className="border-primary shadow-md relative" data-testid="card-plan-premium">
            <div className="absolute -top-3 left-1/2 -translate-x-1/2">
              <Badge className="bg-[var(--public-green)] text-primary-foreground px-3 py-1">Most Popular</Badge>
            </div>
            <CardHeader>
              <div className="flex items-center gap-2 mb-2">
                <div className="w-10 h-10 rounded-full bg-yellow-100 flex items-center justify-center">
                  <Crown className="w-5 h-5 text-yellow-600" />
                </div>
                <div>
                  <CardTitle>Premium</CardTitle>
                  <CardDescription>For dedicated storytellers</CardDescription>
                </div>
              </div>
              <div className="mt-2">
                {billingCycle === "monthly" ? (
                  <>
                    <span className="text-3xl font-bold">${PREMIUM_PRICE_MONTHLY}</span>
                    <span className="text-muted-foreground">/month</span>
                  </>
                ) : (
                  <>
                    <span className="text-3xl font-bold">${PREMIUM_PRICE_ANNUAL}</span>
                    <span className="text-muted-foreground">/year</span>
                    <p className="text-sm text-green-600 mt-1">
                      ${(PREMIUM_PRICE_ANNUAL / 12).toFixed(2)}/month — save {ANNUAL_SAVINGS > 0 ? `${ANNUAL_SAVINGS}%` : "vs monthly"}
                    </p>
                  </>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <ul className="space-y-2">
                {FEATURES_PREMIUM.map((f) => (
                  <li key={f} className="flex items-center gap-2 text-sm">
                    <Check className="w-4 h-4 text-primary shrink-0" />
                    {f}
                  </li>
                ))}
              </ul>

              {!user ? (
                <Link href="/auth?mode=register">
                  <Button className="w-full public-cta" data-testid="button-premium-signup">
                    Start Free, Upgrade Later
                  </Button>
                </Link>
              ) : isPremium ? (
                <Button disabled className="w-full" data-testid="button-premium-active">
                  <Crown className="w-4 h-4 mr-2" />
                  {subscription?.billingCycle === "annual" ? "Annual Plan Active" : "Premium Active"}
                </Button>
              ) : isCheckingOutPremium ? (
                <Button variant="outline" className="w-full" onClick={cancelCheckout} data-testid="button-cancel-premium-checkout">
                  <X className="w-4 h-4 mr-2" />
                  Cancel
                </Button>
              ) : (
                <Button
                  className="w-full public-cta"
                  onClick={startPremiumCheckout}
                  disabled={isCheckingOutGift}
                  data-testid="button-upgrade-premium"
                >
                  Upgrade — {billingCycle === "annual" ? `$${PREMIUM_PRICE_ANNUAL}/yr` : `$${PREMIUM_PRICE_MONTHLY}/mo`}
                </Button>
              )}
            </CardContent>
          </Card>
        </div>

        {isCheckingOutPremium && (
          <Card className="border-primary" data-testid="card-premium-checkout">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">
                Complete Your Upgrade —{" "}
                {checkoutMode === "premium-annual"
                  ? `Annual Plan ($${PREMIUM_PRICE_ANNUAL}/year)`
                  : `Monthly Plan ($${PREMIUM_PRICE_MONTHLY}/month)`}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {checkoutMode === "premium-monthly" ? (
                <StripeCheckoutButton product="premium_monthly" className="w-full" />
              ) : (
                <StripeCheckoutButton product="premium_annual" className="w-full" />
              )}
            </CardContent>
          </Card>
        )}

        <Card className="border-dashed" data-testid="card-video-addon">
          <CardHeader>
            <div className="flex items-center gap-2">
              <Video className="w-5 h-5 text-secondary" />
              <CardTitle className="text-base">Video Add-on</CardTitle>
              <Badge variant="outline">${VIDEO_UPGRADE_PRICE} one-time</Badge>
            </div>
            <CardDescription>
              Premium subscribers can add video recording and upload. Manage this in your profile settings.
            </CardDescription>
          </CardHeader>
        </Card>

        <Card className="border-[#d9c9a8] bg-[#fffdf8]" data-testid="card-legacy-voice-addon">
          <CardHeader>
            <div className="flex flex-wrap items-center gap-2">
              <HeartHandshake className="h-5 w-5 text-[#8a7136]" />
              <CardTitle className="text-base">Legacy Voice</CardTitle>
              <Badge variant="outline">$24.99/month + usage</Badge>
            </div>
            <CardDescription>
              Set up your own voice while alive. After proof review, named family contacts can ask about your memories using only your approved recordings.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              The speaker subscribes for setup. Each contact subscribes separately after activation and pays generated audio usage at the administrator-set rate.
            </p>
            <div className="flex flex-wrap gap-3 text-xs">
              <Link href="/terms" className="underline">Terms</Link>
              <Link href="/privacy" className="underline">Voice data privacy</Link>
            </div>
            <Link href={user ? "/legacy-voice" : "/auth?mode=register&redirect=%2Flegacy-voice"}>
              <Button className="w-full public-cta">Explore Legacy Voice</Button>
            </Link>
          </CardContent>
        </Card>

        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-2xl font-bold flex items-center gap-2">
                <Gift className="w-6 h-6 text-secondary" />
                Gift a Subscription
              </h2>
              <p className="text-muted-foreground mt-1">Give the gift of memories to someone you love.</p>
            </div>
            {isCheckingOutGift ? (
              <Button variant="outline" onClick={cancelCheckout} data-testid="button-cancel-gift">
                <X className="w-4 h-4 mr-2" /> Cancel
              </Button>
            ) : (
              <Button
                variant="outline"
                onClick={startGiftCheckout}
                disabled={isCheckingOutPremium}
                data-testid="button-toggle-gift"
              >
                Give a Gift
              </Button>
            )}
          </div>

          {isCheckingOutGift && (
            <Card data-testid="card-gift-purchase">
              <CardContent className="pt-6 space-y-6">
                {giftPurchased ? (
                  <div className="text-center space-y-4">
                    <div className="text-4xl">🎁</div>
                    <h3 className="text-xl font-semibold">Gift Purchased!</h3>
                    <p className="text-muted-foreground">Share this code with your recipient:</p>
                    <div className="bg-muted rounded-xl p-4">
                      <p className="text-2xl font-mono font-bold tracking-widest" data-testid="text-gift-code">
                        {giftPurchased.code}
                      </p>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      Or send them to <Link href="/redeem" className="text-primary underline">/redeem</Link> to enter their code.
                    </p>
                    <Button onClick={() => { setGiftPurchased(null); setRecipientEmail(""); }} data-testid="button-buy-another-gift">
                      Buy Another Gift
                    </Button>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-3 gap-3">
                      {GIFT_OPTIONS.map(({ months, price, label, description, popular }) => (
                        <button
                          key={months}
                          onClick={() => setSelectedGiftMonths(months as 1 | 6 | 12)}
                          className={`relative p-4 rounded-xl border-2 text-left transition-colors ${
                            selectedGiftMonths === months
                              ? "border-primary bg-primary/5"
                              : "border-border hover:border-primary/40"
                          }`}
                          data-testid={`button-gift-${months}month`}
                        >
                          {popular && (
                            <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 text-xs bg-secondary text-white px-2 py-0.5 rounded-full font-medium">
                              Popular
                            </span>
                          )}
                          <p className="font-semibold text-sm">{label}</p>
                          <p className="text-xs text-muted-foreground">{description}</p>
                          <p className="font-bold mt-1">${price}</p>
                        </button>
                      ))}
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="recipient-email">Recipient's Email (optional)</Label>
                      <Input
                        id="recipient-email"
                        type="email"
                        placeholder="friend@example.com"
                        value={recipientEmail}
                        onChange={(e) => setRecipientEmail(e.target.value)}
                        data-testid="input-recipient-email"
                      />
                      <p className="text-xs text-muted-foreground">
                        We'll send the gift code to their inbox. Leave blank to receive the code yourself.
                      </p>
                    </div>

                    {user ? (
                      <StripeCheckoutButton
                        product={`gift_${selectedGiftMonths}_month${selectedGiftMonths === 1 ? "" : "s"}`}
                        recipientEmail={recipientEmail.trim() || undefined}
                        className="w-full"
                      />
                    ) : (
                      <Link href="/auth">
                        <Button className="w-full" data-testid="button-login-to-gift">
                          Sign in to purchase a gift
                        </Button>
                      </Link>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
          )}
        </div>

        <Card data-testid="card-feature-comparison">
          <CardHeader>
            <CardTitle>Full Feature Comparison</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b">
                    <th className="text-left py-3 font-medium">Feature</th>
                    <th className="text-center py-3 px-4 font-medium">Free</th>
                    <th className="text-center py-3 px-4 font-medium">Premium</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ["Voice recordings", true, true],
                    ["AI transcription", true, true],
                    ["Timeline & search", true, true],
                    ["Sharing & comments", true, true],
                    ["Family spaces", true, true],
                    ["Story prompts", true, true],
                    ["Storage", "500 MB", "5 GB"],
                    ["Video (Add-on)", false, "Add-on"],
                    ["Narrative export", false, true],
                    ["Memoir PDF", false, true],
                    ["Priority AI", false, true],
                    ["Annual billing", false, true],
                    ["Gift subscriptions", true, true],
                  ].map(([feature, free, premium]) => (
                    <tr key={String(feature)} className="border-b last:border-0">
                      <td className="py-3 font-medium">{feature}</td>
                      <td className="text-center py-3 px-4">
                        {typeof free === "boolean" ? (
                          free ? <Check className="w-4 h-4 mx-auto text-primary" /> : <span className="text-muted-foreground">—</span>
                        ) : (
                          <span className="text-sm">{free}</span>
                        )}
                      </td>
                      <td className="text-center py-3 px-4">
                        {typeof premium === "boolean" ? (
                          premium ? <Check className="w-4 h-4 mx-auto text-primary" /> : <span className="text-muted-foreground">—</span>
                        ) : (
                          <span className="text-sm font-medium">{premium}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        <div className="text-center">
          <Link href="/redeem">
            <Button variant="outline" className="public-outline" data-testid="button-redeem-code">
              <Gift className="w-4 h-4 mr-2" />
              Redeem a Gift Code
            </Button>
          </Link>
        </div>
      </div>
      </main>
      <PublicFooter />
    </div>
  );
}
