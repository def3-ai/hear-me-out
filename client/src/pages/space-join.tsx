import { useState, useEffect } from "react";
import { useSearch, useLocation } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { useInviteInfo, useJoinSpace } from "@/hooks/use-spaces";
import type { InviteInfo } from "@/hooks/use-spaces";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { Users, Mic, Eye, Crown, Loader2 } from "lucide-react";

const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  contributor: "Contributor — you can record into this space",
  viewer: "Viewer — you can listen to recordings",
};

export default function SpaceJoinPage() {
  const search = useSearch();
  const params = new URLSearchParams(search);
  const token = params.get("token") || "";
  const [, navigate] = useLocation();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { toast } = useToast();

  const { data: inviteInfo, isLoading: infoLoading, error: infoError } = useInviteInfo(token);
  const joinSpace = useJoinSpace();

  const [guestName, setGuestName] = useState("");
  const [joiningAsGuest, setJoiningAsGuest] = useState(false);

  useEffect(() => {
    if (inviteInfo?.guestName) {
      setGuestName(inviteInfo.guestName);
    }
  }, [inviteInfo]);

  if (!token) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <p className="text-muted-foreground">Invalid invite link.</p>
      </div>
    );
  }

  if (authLoading || infoLoading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (infoError || !inviteInfo) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center max-w-sm mx-auto">
        <div className="w-16 h-16 rounded-full bg-destructive/10 flex items-center justify-center mb-4">
          <Users className="w-8 h-8 text-destructive" />
        </div>
        <h2 className="text-xl font-bold mb-2">Invite not valid</h2>
        <p className="text-muted-foreground text-sm">This invite link has expired, been revoked, or doesn't exist.</p>
      </div>
    );
  }

  const info = inviteInfo as InviteInfo;

  const handleJoinAuthenticated = async () => {
    try {
      await joinSpace.mutateAsync(token);
      toast({ title: "Joined!", description: `You've joined "${info.spaceName}"` });
      navigate(`/spaces/${info.spaceId}`);
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    }
  };

  const handleJoinAsGuest = async () => {
    if (!guestName.trim()) return;
    setJoiningAsGuest(true);
    try {
      const res = await fetch(`/api/invite/${token}/guest-session`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ guestName: guestName.trim() }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.message || "Failed to join");
      }
      toast({ title: "Welcome!", description: `Recording into "${info.spaceName}" as ${guestName.trim()}` });
      navigate(`/spaces/${info.spaceId}/guest-record`);
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    } finally {
      setJoiningAsGuest(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <div className="text-center mb-6">
          <div className="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-4">
            <Users className="w-8 h-8 text-primary" />
          </div>
          <h1 className="text-2xl font-bold mb-1">You're invited!</h1>
          <p className="text-muted-foreground text-sm">
            Join <strong>"{info.spaceName}"</strong> as a <strong>{info.role}</strong>
          </p>
          <p className="text-xs text-muted-foreground mt-1">{ROLE_LABELS[info.role]}</p>
        </div>

        {isAuthenticated ? (
          <Card>
            <CardContent className="p-5 space-y-3">
              <p className="text-sm text-center text-muted-foreground">You're signed in. Click below to join.</p>
              <Button
                className="w-full"
                onClick={handleJoinAuthenticated}
                disabled={joinSpace.isPending}
                data-testid="button-join-as-user"
              >
                {joinSpace.isPending ? (
                  <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Joining…</>
                ) : (
                  "Join Space"
                )}
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            <Card>
              <CardContent className="p-5 space-y-3">
                <h3 className="font-semibold text-sm">Record as a guest</h3>
                <p className="text-xs text-muted-foreground">
                  No account needed — enter your name and start contributing.
                </p>
                <Input
                  placeholder="Your name"
                  value={guestName}
                  onChange={e => setGuestName(e.target.value)}
                  data-testid="input-guest-name"
                  onKeyDown={e => e.key === "Enter" && handleJoinAsGuest()}
                />
                <Button
                  className="w-full"
                  onClick={handleJoinAsGuest}
                  disabled={!guestName.trim() || joiningAsGuest}
                  data-testid="button-join-as-guest"
                >
                  {joiningAsGuest ? (
                    <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Starting…</>
                  ) : (
                    <><Mic className="w-4 h-4 mr-2" /> Continue as guest</>
                  )}
                </Button>
              </CardContent>
            </Card>
            <div className="text-center">
              <p className="text-xs text-muted-foreground mb-2">Have an account?</p>
              <Button variant="outline" className="w-full" onClick={() => navigate("/auth")} data-testid="button-sign-in-to-join">
                Sign in to join
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
