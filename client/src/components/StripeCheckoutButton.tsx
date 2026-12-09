import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";

interface StripeCheckoutButtonProps {
  product: string;
  recipientEmail?: string;
  className?: string;
}

export default function StripeCheckoutButton({
  product,
  recipientEmail,
  className,
}: StripeCheckoutButtonProps) {
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  const startCheckout = async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/stripe/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product, recipientEmail }),
      });
      const data = await response.json();
      if (!response.ok || typeof data.url !== "string") {
        throw new Error(data.message || "Unable to start Stripe checkout");
      }
      window.location.assign(data.url);
    } catch (error) {
      console.error("Stripe checkout failed", error);
      toast({
        title: "Checkout unavailable",
        description: error instanceof Error ? error.message : "Unable to start Stripe checkout",
        variant: "destructive",
      });
      setLoading(false);
    }
  };

  return (
    <Button className={className} onClick={startCheckout} disabled={loading} data-testid="button-stripe-checkout">
      {loading ? "Opening checkout…" : "Pay securely with Stripe"}
    </Button>
  );
}