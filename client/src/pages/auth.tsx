import { useState, useEffect, useCallback } from "react";
import { useAuth } from "@/hooks/use-auth";
import { useLocation } from "wouter";
import { useBrand } from "@/lib/brand-context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { Loader2, Mail, Lock, User, ArrowLeft, CheckCircle, Shield } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import defaultLogo from "../assets/logo-transparent.png";
import { PublicFooter, PublicHeader } from "@/components/PublicChrome";

type AuthMode = "login" | "register" | "forgot" | "reset" | "totp";

export default function AuthPage() {
  const params = new URLSearchParams(window.location.search);
  const urlMode = params.get("mode");
  const resetToken = params.get("token");

  const getInitialMode = (): AuthMode => {
    if (urlMode === "reset" && resetToken) return "reset";
    if (urlMode === "register") return "register";
    if (urlMode === "forgot") return "forgot";
    return "login";
  };

  const [mode, setMode] = useState<AuthMode>(getInitialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [resetSuccess, setResetSuccess] = useState(false);
  const [forgotSuccess, setForgotSuccess] = useState(false);
  const [totpToken, setTotpToken] = useState("");
  const { loginWithCredentials, register, isLoggingIn, isRegistering, isAuthenticated } = useAuth();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const brand = useBrand();
  const logoSrc = brand.logoUrl || defaultLogo;

  const redirectTo = params.get("redirect") || "/";

  useEffect(() => {
    if (isAuthenticated) {
      setLocation(redirectTo);
    }
  }, [isAuthenticated, setLocation, redirectTo]);

  useEffect(() => {
    const titles: Record<AuthMode, string> = {
      login: "Sign In — hear me out!",
      register: "Create Account — hear me out!",
      forgot: "Forgot Password — hear me out!",
      reset: "Reset Password — hear me out!",
      totp: "Two-Factor Authentication — hear me out!",
    };
    document.title = titles[mode];
  }, [mode]);

  if (isAuthenticated) {
    return null;
  }

  const handleLoginRegister = async (e: React.FormEvent) => {
    e.preventDefault();

    try {
      if (mode === "login") {
        const result = await loginWithCredentials({ email, password });
        if (result?.requiresTOTP) {
          setMode("totp");
          return;
        }
      } else {
        await register({ email, password, firstName, lastName });
      }
      setLocation(redirectTo);
    } catch (error: any) {
      const message = error?.message || (mode === "login" ? "Login failed" : "Registration failed");
      let displayMessage = message;
      try {
        const parsed = JSON.parse(message);
        displayMessage = parsed.message || message;
      } catch {}
      toast({
        title: mode === "login" ? "Sign In Failed" : "Registration Failed",
        description: displayMessage,
        variant: "destructive",
      });
    }
  };

  const handleTotpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await loginWithCredentials({ email, password, totpToken });
      setLocation(redirectTo);
    } catch (error: any) {
      const message = error?.message || "Authentication failed";
      let displayMessage = message;
      try {
        const parsed = JSON.parse(message);
        displayMessage = parsed.message || message;
      } catch {}
      toast({
        title: "Sign In Failed",
        description: displayMessage,
        variant: "destructive",
      });
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);

    try {
      await apiRequest("POST", "/api/auth/forgot-password", { email });
      setForgotSuccess(true);
    } catch (error: any) {
      toast({
        title: "Error",
        description: "Something went wrong. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();

    if (password !== confirmPassword) {
      toast({
        title: "Passwords Don't Match",
        description: "Please make sure both passwords match.",
        variant: "destructive",
      });
      return;
    }

    setIsSubmitting(true);

    try {
      const res = await apiRequest("POST", "/api/auth/reset-password", {
        token: resetToken,
        password,
      });
      await res.json();
      setResetSuccess(true);
    } catch (error: any) {
      let msg = "Something went wrong. Please try again.";
      try {
        const parsed = JSON.parse(error?.message || "");
        msg = parsed.message || msg;
      } catch {}
      toast({
        title: "Reset Failed",
        description: msg,
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const getTitle = () => {
    switch (mode) {
      case "login": return "Welcome Back";
      case "register": return "Create Your Account";
      case "forgot": return "Reset Your Password";
      case "reset": return "Set a New Password";
      case "totp": return "Two-Factor Authentication";
    }
  };

  const getSubtitle = () => {
    switch (mode) {
      case "login": return "Sign in to continue capturing your stories";
      case "register": return "Join thousands preserving their family memories";
      case "forgot": return "We'll send a reset link to your email";
      case "reset": return "Choose a strong password to protect your memories";
      case "totp": return "Enter the 6-digit code from your authenticator app";
    }
  };

  return (
    <div className="public-site min-h-screen">
      <PublicHeader />
      <main className="public-auth-shell">
        <div className="public-auth-layout">
          <aside className="public-auth-aside">
            <div>
              <img src={logoSrc} alt={brand.appName} className="h-12 w-auto max-w-[11rem] object-contain object-left mb-12 brightness-0 invert" />
              <p className="public-kicker text-[#87d6a4] mb-5">A living record</p>
              <h1>Your stories, saved in your own voice.</h1>
            </div>
            <p className="text-sm leading-6">{brand.tagline}</p>
          </aside>

          <div className="public-auth-card">
            <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xl text-center" data-testid="text-auth-title">
              {getTitle()}
            </CardTitle>
            <p className="text-sm text-center text-muted-foreground mt-1">
              {getSubtitle()}
            </p>
          </CardHeader>
          <CardContent className="pt-4">
            {mode === "forgot" && forgotSuccess ? (
              <div className="text-center space-y-4 py-4">
                <CheckCircle className="w-12 h-12 text-green-500 mx-auto" aria-hidden="true" />
                <div>
                  <p className="font-medium text-foreground" data-testid="text-forgot-success">Check your email</p>
                  <p className="text-sm text-muted-foreground mt-1">
                    If an account exists for <strong>{email}</strong>, we've sent a password reset link.
                  </p>
                </div>
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => { setMode("login"); setForgotSuccess(false); setEmail(""); }}
                  data-testid="button-back-to-login"
                >
                  <ArrowLeft className="w-4 h-4 mr-2" aria-hidden="true" />
                  Back to Sign In
                </Button>
              </div>
            ) : mode === "reset" && resetSuccess ? (
              <div className="text-center space-y-4 py-4">
                <CheckCircle className="w-12 h-12 text-green-500 mx-auto" aria-hidden="true" />
                <div>
                  <p className="font-medium text-foreground" data-testid="text-reset-success">Password updated!</p>
                  <p className="text-sm text-muted-foreground mt-1">
                    Your password has been reset. You can now sign in with your new password.
                  </p>
                </div>
                <Button
                  className="w-full"
                  onClick={() => { setMode("login"); setResetSuccess(false); setPassword(""); setConfirmPassword(""); }}
                  data-testid="button-sign-in-after-reset"
                >
                  Sign In
                </Button>
              </div>
            ) : mode === "totp" ? (
              <form onSubmit={handleTotpSubmit} className="space-y-4" noValidate>
                <div className="flex justify-center mb-2">
                  <div className="w-14 h-14 rounded-full bg-primary/10 flex items-center justify-center">
                    <Shield className="w-7 h-7 text-primary" aria-hidden="true" />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="totp-code">Authentication Code</Label>
                  <Input
                    id="totp-code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={totpToken}
                    onChange={(e) => setTotpToken(e.target.value.replace(/\D/g, ""))}
                    placeholder="000000"
                    required
                    autoComplete="one-time-code"
                    autoFocus
                    className="text-center text-2xl tracking-widest font-mono"
                    data-testid="input-totp-code"
                  />
                </div>
                <Button
                  type="submit"
                  className="w-full"
                  disabled={totpToken.length !== 6 || isLoggingIn}
                  data-testid="button-submit-totp"
                >
                  {isLoggingIn && <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />}
                  Verify
                </Button>
                <div className="text-center">
                  <button
                    type="button"
                    onClick={() => { setMode("login"); setTotpToken(""); }}
                    className="text-sm text-primary font-medium hover:underline cursor-pointer"
                    data-testid="button-back-to-login-totp"
                  >
                    <ArrowLeft className="w-3 h-3 inline mr-1" aria-hidden="true" />
                    Back to Sign In
                  </button>
                </div>
              </form>
            ) : mode === "forgot" ? (
              <form onSubmit={handleForgotPassword} className="space-y-4" noValidate>
                <div className="space-y-2">
                  <Label htmlFor="forgot-email">Email address</Label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
                    <Input
                      id="forgot-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      required
                      autoComplete="email"
                      className="pl-9"
                      data-testid="input-forgot-email"
                    />
                  </div>
                </div>
                <Button
                  type="submit"
                  className="w-full"
                  disabled={isSubmitting}
                  data-testid="button-send-reset"
                >
                  {isSubmitting && <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />}
                  Send Reset Link
                </Button>
                <div className="text-center">
                  <button
                    type="button"
                    onClick={() => setMode("login")}
                    className="text-sm text-primary font-medium hover:underline cursor-pointer"
                    data-testid="button-back-to-login-link"
                  >
                    <ArrowLeft className="w-3 h-3 inline mr-1" aria-hidden="true" />
                    Back to Sign In
                  </button>
                </div>
              </form>
            ) : mode === "reset" ? (
              <form onSubmit={handleResetPassword} className="space-y-4" noValidate>
                <div className="space-y-2">
                  <Label htmlFor="new-password">New Password</Label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
                    <Input
                      id="new-password"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="At least 6 characters"
                      required
                      minLength={6}
                      autoComplete="new-password"
                      className="pl-9"
                      data-testid="input-new-password"
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="confirm-password">Confirm Password</Label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
                    <Input
                      id="confirm-password"
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter your password"
                      required
                      minLength={6}
                      autoComplete="new-password"
                      className="pl-9"
                      data-testid="input-confirm-password"
                    />
                  </div>
                </div>
                <Button
                  type="submit"
                  className="w-full"
                  disabled={isSubmitting}
                  data-testid="button-reset-password"
                >
                  {isSubmitting && <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />}
                  Set New Password
                </Button>
              </form>
            ) : (
              <>
                <form onSubmit={handleLoginRegister} className="space-y-4" noValidate>
                  {mode === "register" && (
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-2">
                        <Label htmlFor="firstName">First Name</Label>
                        <div className="relative">
                          <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
                          <Input
                            id="firstName"
                            value={firstName}
                            onChange={(e) => setFirstName(e.target.value)}
                            placeholder="First"
                            autoComplete="given-name"
                            className="pl-9"
                            data-testid="input-first-name"
                          />
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="lastName">Last Name</Label>
                        <div className="relative">
                          <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
                          <Input
                            id="lastName"
                            value={lastName}
                            onChange={(e) => setLastName(e.target.value)}
                            placeholder="Last"
                            autoComplete="family-name"
                            className="pl-9"
                            data-testid="input-last-name"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="space-y-2">
                    <Label htmlFor="email">Email address</Label>
                    <div className="relative">
                      <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
                      <Input
                        id="email"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                        required
                        autoComplete="email"
                        className="pl-9"
                        data-testid="input-email"
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="password">Password</Label>
                      {mode === "login" && (
                        <button
                          type="button"
                          onClick={() => setMode("forgot")}
                          className="text-xs text-primary hover:underline cursor-pointer"
                          data-testid="button-forgot-password"
                        >
                          Forgot password?
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
                      <Input
                        id="password"
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={mode === "register" ? "At least 6 characters" : "Your password"}
                        required
                        minLength={mode === "register" ? 6 : undefined}
                        autoComplete={mode === "register" ? "new-password" : "current-password"}
                        className="pl-9"
                        data-testid="input-password"
                      />
                    </div>
                  </div>

                  <Button
                    type="submit"
                    className="w-full"
                    disabled={isLoggingIn || isRegistering}
                    data-testid="button-submit-auth"
                  >
                    {(isLoggingIn || isRegistering) && <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />}
                    {mode === "login" ? "Sign In" : "Create Account"}
                  </Button>
                </form>

                <div className="mt-4 text-center text-sm">
                  {mode === "login" ? (
                    <p className="text-muted-foreground">
                      New to hear me out?{" "}
                      <button
                        onClick={() => setMode("register")}
                        className="text-primary font-medium hover:underline cursor-pointer"
                        data-testid="button-switch-register"
                      >
                        Create a free account
                      </button>
                    </p>
                  ) : (
                    <p className="text-muted-foreground">
                      Already have an account?{" "}
                      <button
                        onClick={() => setMode("login")}
                        className="text-primary font-medium hover:underline cursor-pointer"
                        data-testid="button-switch-login"
                      >
                        Sign In
                      </button>
                    </p>
                  )}
                </div>
              </>
            )}
          </CardContent>
            </Card>
          </div>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
