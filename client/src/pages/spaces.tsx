import { useState } from "react";
import { Link } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { useSpaces, useCreateSpace, useDeleteSpace } from "@/hooks/use-spaces";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { Users, Plus, Trash2, ChevronRight, Crown, Eye, Mic } from "lucide-react";

const ROLE_LABELS: Record<string, { label: string; color: string }> = {
  owner: { label: "Owner", color: "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300" },
  contributor: { label: "Contributor", color: "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300" },
  viewer: { label: "Viewer", color: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300" },
};

const ROLE_ICONS: Record<string, JSX.Element> = {
  owner: <Crown className="w-3 h-3" />,
  contributor: <Mic className="w-3 h-3" />,
  viewer: <Eye className="w-3 h-3" />,
};

export default function SpacesPage() {
  const { isAuthenticated, login } = useAuth();
  const { data: spaces, isLoading } = useSpaces();
  const createSpace = useCreateSpace();
  const deleteSpace = useDeleteSpace();
  const { toast } = useToast();

  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");

  if (!isAuthenticated) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <div className="w-20 h-20 rounded-full bg-muted flex items-center justify-center mb-6">
          <Users className="w-10 h-10 text-muted-foreground" />
        </div>
        <h2 className="text-2xl font-bold mb-2">Family Spaces</h2>
        <p className="text-muted-foreground mb-6">Sign in to create and join shared spaces</p>
        <Button size="lg" onClick={() => login()} data-testid="button-login-spaces">Sign In</Button>
      </div>
    );
  }

  const handleCreate = async () => {
    if (!name.trim()) return;
    try {
      await createSpace.mutateAsync({ name: name.trim(), description: description.trim() || undefined });
      setName("");
      setDescription("");
      setShowCreate(false);
      toast({ title: "Space created" });
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    }
  };

  const handleDelete = async (id: number, spaceName: string) => {
    if (!confirm(`Delete space "${spaceName}"? This will also delete all recordings in it.`)) return;
    try {
      await deleteSpace.mutateAsync(id);
      toast({ title: "Space deleted" });
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    }
  };

  return (
    <div className="max-w-2xl mx-auto px-4 py-8">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Users className="w-6 h-6 text-primary" />
            Family Spaces
          </h1>
          <p className="text-muted-foreground text-sm mt-1">Shared timelines for families and groups</p>
        </div>
        <Button onClick={() => setShowCreate(true)} data-testid="button-create-space">
          <Plus className="w-4 h-4 mr-2" />
          New Space
        </Button>
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map(i => <Skeleton key={i} className="h-24 w-full rounded-xl" />)}
        </div>
      ) : !spaces?.length ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-16 text-center">
            <div className="w-16 h-16 rounded-full bg-muted flex items-center justify-center mb-4">
              <Users className="w-8 h-8 text-muted-foreground" />
            </div>
            <h3 className="font-semibold mb-1">No spaces yet</h3>
            <p className="text-sm text-muted-foreground mb-4">
              Create a space to share memories with family and friends
            </p>
            <Button onClick={() => setShowCreate(true)} data-testid="button-create-first-space">
              <Plus className="w-4 h-4 mr-2" />
              Create your first Space
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {spaces.map(space => {
            const roleInfo = ROLE_LABELS[space.role] || ROLE_LABELS.viewer;
            const roleIcon = ROLE_ICONS[space.role];
            return (
              <Card key={space.id} className="hover:shadow-md transition-shadow" data-testid={`card-space-${space.id}`}>
                <CardContent className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <Link href={`/spaces/${space.id}`} className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <h3 className="font-semibold text-base truncate" data-testid={`text-space-name-${space.id}`}>
                          {space.name}
                        </h3>
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${roleInfo.color}`}
                          data-testid={`badge-role-${space.id}`}>
                          {roleIcon}
                          {roleInfo.label}
                        </span>
                      </div>
                      {space.description && (
                        <p className="text-sm text-muted-foreground truncate">{space.description}</p>
                      )}
                    </Link>
                    <div className="flex items-center gap-1 shrink-0">
                      {space.role === "owner" && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-destructive hover:text-destructive"
                          onClick={() => handleDelete(space.id, space.name)}
                          data-testid={`button-delete-space-${space.id}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      )}
                      <Link href={`/spaces/${space.id}`}>
                        <Button variant="ghost" size="icon" className="h-8 w-8" data-testid={`button-open-space-${space.id}`}>
                          <ChevronRight className="w-4 h-4" />
                        </Button>
                      </Link>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog open={showCreate} onOpenChange={setShowCreate}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create a new Space</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <div>
              <label className="text-sm font-medium mb-1 block">Name *</label>
              <Input
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="e.g. Smith Family Memories"
                data-testid="input-space-name"
                onKeyDown={e => e.key === "Enter" && handleCreate()}
              />
            </div>
            <div>
              <label className="text-sm font-medium mb-1 block">Description</label>
              <Textarea
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder="A short description (optional)"
                rows={2}
                data-testid="input-space-description"
              />
            </div>
            <div className="flex gap-2 justify-end">
              <Button variant="outline" onClick={() => setShowCreate(false)} data-testid="button-cancel-create-space">
                Cancel
              </Button>
              <Button
                onClick={handleCreate}
                disabled={!name.trim() || createSpace.isPending}
                data-testid="button-confirm-create-space"
              >
                {createSpace.isPending ? "Creating…" : "Create Space"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
