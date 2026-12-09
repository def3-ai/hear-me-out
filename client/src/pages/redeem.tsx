import { useState, useEffect } from "react";
import { useLocation, Link } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { Gift, CheckCircle, RefreshCw, ArrowRight } from "lucide-react";
import { PublicFooter, PublicHeader } from "@/components/PublicChrome";

export default function RedeemPage() {
  const { isAuthenticated, isLoading } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const params = new URLSearchParams(window.location.search);
  const codeFromUrl = params.get("code") || "";

  const [code, setCode] = useState(codeFromUrl.toUpperCase());
  const [redeemed, setRedeemed] = useState<{ months: number } | null>(null);

  const redeemMutation = useMutation({
    mutationFn: async (giftCode: string) => {
      const res = await apiRequest("POST", "/api/gifts/redeem", { code: giftCode });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.message || "Failed to redeem gift");
      }
      return res.json();
    },
    onSuccess: (data) => {
      setRedeemed({ months: data.gift?.months ?? 1 });
      queryClient.invalidateQueries({ queryKey: ["/api/subscription"] });
      queryClient.invalidateQueries({ queryKey: ["/api/auth/user"] });
      queryClient.invalidateQueries({ queryKey: ["/api/billing/history"] });
      toast({ title: "Gift redeemed!", description: data.message || "Premium access activated." });
    },
    onError: (error: Error) => {
      toast({ title: error.message || "Failed to redeem gift", variant: "destructive" });
    },
  });

  const handleRedeem = () => {
    if (!code.trim()) {
      toast({ title: "Please enter a gift code", variant: "destructive" });
      return;
    }
    redeemMutation.mutate(code.trim().toUpperCase());
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") handleRedeem();
  };

  if (isLoading) {
    return (
      <div className="public-site min-h-screen">
        <PublicHeader />
        <div className="public-centered-page flex items-center justify-center">
          <RefreshCw className="w-6 h-6 animate-spin text-[var(--public-green)]" />
        </div>
      </div>
    );
  }

  return (
    <div className="public-site min-h-screen">
      <PublicHeader />
      <main className="public-centered-page flex flex-col items-center justify-center">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <div className="w-16 h-16 rounded-full bg-[var(--public-mint)] flex items-center justify-center mx-auto">
            <Gift className="w-8 h-8 text-[var(--public-green)]" />
          </div>
          <p className="public-kicker">A gift of stories</p>
          <h1 className="public-display text-4xl">Redeem a gift</h1>
          <p className="text-[var(--public-soft-ink)]">
            Enter your gift code below to activate premium access.
          </p>
        </div>

        {redeemed ? (
          <Card data-testid="card-redeem-success">
            <CardContent className="pt-8 pb-8 text-center space-y-4">
              <div className="w-16 h-16 rounded-full bg-green-100 flex items-center justify-center mx-auto">
                <CheckCircle className="w-8 h-8 text-green-600" />
              </div>
              <h2 className="text-xl font-semibold">Gift Redeemed!</h2>
              <p className="text-muted-foreground">
                {redeemed.months} month{redeemed.months > 1 ? "s" : ""} of premium access has been added to your account.
              </p>
              <div className="flex flex-col gap-2 pt-2">
                <Link href="/record">
                  <Button className="w-full public-cta" data-testid="button-start-recording">
                    <ArrowRight className="w-4 h-4 mr-2" />
                    Start Recording
                  </Button>
                </Link>
                <Link href="/profile">
                  <Button variant="outline" className="w-full public-outline" data-testid="button-view-profile">
                    View Your Plan
                  </Button>
                </Link>
              </div>
            </CardContent>
          </Card>
        ) : (
          <Card data-testid="card-redeem-form">
            <CardHeader>
              <CardTitle className="text-base">Enter Your Code</CardTitle>
              <CardDescription>
                Gift codes are 12 characters long (letters and numbers).
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {!isAuthenticated && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 dark:bg-amber-950/20 dark:border-amber-800">
                  <p className="text-sm text-amber-700 dark:text-amber-400">
                    You need to be signed in to redeem a gift.{" "}
                    <Link href={`/auth?redirect=/redeem${codeFromUrl ? `?code=${codeFromUrl}` : ""}`} className="font-medium underline">
                      Sign in or create an account
                    </Link>
                  </p>
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="gift-code">Gift Code</Label>
                <Input
                  id="gift-code"
                  type="text"
                  placeholder="ABCD1234EFGH"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                  onKeyDown={handleKeyDown}
                  maxLength={16}
                  className="text-center text-lg font-mono tracking-widest uppercase"
                  disabled={!isAuthenticated}
                  data-testid="input-gift-code"
                />
              </div>

              <Button
                className="w-full public-cta"
                onClick={handleRedeem}
                disabled={!isAuthenticated || !code.trim() || redeemMutation.isPending}
                data-testid="button-redeem-submit"
              >
                {redeemMutation.isPending ? (
                  <>
                    <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                    Redeeming...
                  </>
                ) : (
                  <>
                    <Gift className="w-4 h-4 mr-2" />
                    Redeem Gift
                  </>
                )}
              </Button>

              <div className="text-center">
                <Link href="/pricing" className="text-sm text-muted-foreground hover:text-foreground underline" data-testid="link-view-pricing">
                  View pricing plans
                </Link>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
      </main>
      <PublicFooter />
    </div>
  );
}
