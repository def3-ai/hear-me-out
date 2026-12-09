import { useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { useCollections, useCreateCollection, useUpdateCollection, useDeleteCollection } from "@/hooks/use-tags-collections";
import { useTags, useCreateTag, useUpdateTag, useDeleteTag } from "@/hooks/use-tags-collections";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { FolderOpen, Tag, Plus, Edit2, Trash2, BookOpen, X } from "lucide-react";
import { Link } from "wouter";
import type { Collection, Tag as TagType } from "@shared/schema";

const TAG_COLORS = [
  "#6366f1", "#8b5cf6", "#ec4899", "#ef4444", "#f97316",
  "#eab308", "#22c55e", "#06b6d4", "#3b82f6", "#64748b",
];

export default function CollectionsPage() {
  const { isAuthenticated, login } = useAuth();
  const { data: collections, isLoading: collectionsLoading } = useCollections();
  const { data: tags, isLoading: tagsLoading } = useTags();
  const createCollection = useCreateCollection();
  const updateCollection = useUpdateCollection();
  const deleteCollection = useDeleteCollection();
  const createTag = useCreateTag();
  const updateTag = useUpdateTag();
  const deleteTag = useDeleteTag();
  const { toast } = useToast();

  const [newColName, setNewColName] = useState("");
  const [newColDesc, setNewColDesc] = useState("");
  const [editingCollection, setEditingCollection] = useState<(typeof collections extends (infer T)[] | undefined ? T : never) | null>(null);
  const [editColName, setEditColName] = useState("");
  const [editColDesc, setEditColDesc] = useState("");

  const [newTagName, setNewTagName] = useState("");
  const [newTagColor, setNewTagColor] = useState(TAG_COLORS[0]);
  const [editingTag, setEditingTag] = useState<TagType | null>(null);
  const [editTagName, setEditTagName] = useState("");
  const [editTagColor, setEditTagColor] = useState("");

  if (!isAuthenticated) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <div className="w-20 h-20 rounded-full bg-muted flex items-center justify-center mb-6">
          <FolderOpen className="w-10 h-10 text-muted-foreground" />
        </div>
        <h2 className="text-2xl font-bold mb-2">Collections & Tags</h2>
        <p className="text-muted-foreground mb-6">Sign in to manage your collections and tags</p>
        <Button size="lg" onClick={() => login()} data-testid="button-login-collections">Sign In</Button>
      </div>
    );
  }

  const handleCreateCollection = async () => {
    if (!newColName.trim()) return;
    await createCollection.mutateAsync({ name: newColName.trim(), description: newColDesc.trim() || undefined });
    setNewColName("");
    setNewColDesc("");
    toast({ title: "Collection created" });
  };

  const handleUpdateCollection = async () => {
    if (!editingCollection || !editColName.trim()) return;
    await updateCollection.mutateAsync({ id: editingCollection.id, name: editColName.trim(), description: editColDesc || undefined });
    setEditingCollection(null);
    toast({ title: "Collection updated" });
  };

  const handleDeleteCollection = async (id: number, name: string) => {
    if (!confirm(`Delete collection "${name}"? The recordings inside will not be deleted.`)) return;
    await deleteCollection.mutateAsync(id);
    toast({ title: "Collection deleted" });
  };

  const handleCreateTag = async () => {
    if (!newTagName.trim()) return;
    await createTag.mutateAsync({ name: newTagName.trim(), color: newTagColor });
    setNewTagName("");
    setNewTagColor(TAG_COLORS[0]);
    toast({ title: "Tag created" });
  };

  const handleUpdateTag = async () => {
    if (!editingTag || !editTagName.trim()) return;
    await updateTag.mutateAsync({ id: editingTag.id, name: editTagName.trim(), color: editTagColor });
    setEditingTag(null);
    toast({ title: "Tag updated" });
  };

  const handleDeleteTag = async (id: number, name: string) => {
    if (!confirm(`Delete tag "${name}"? It will be removed from all recordings.`)) return;
    await deleteTag.mutateAsync(id);
    toast({ title: "Tag deleted" });
  };

  return (
    <div className="flex-1 overflow-auto">
      <div className="p-6 space-y-6 max-w-3xl mx-auto">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-muted flex items-center justify-center">
            <FolderOpen className="w-5 h-5 text-muted-foreground" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">Collections & Tags</h1>
        </div>

        <Tabs defaultValue="collections">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="collections" data-testid="tab-collections">
              <FolderOpen className="w-4 h-4 mr-2" />
              Collections
            </TabsTrigger>
            <TabsTrigger value="tags" data-testid="tab-tags">
              <Tag className="w-4 h-4 mr-2" />
              Tags
            </TabsTrigger>
          </TabsList>

          {/* Collections Tab */}
          <TabsContent value="collections" className="space-y-4 mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Create Collection</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <Input
                  placeholder="Collection name"
                  value={newColName}
                  onChange={e => setNewColName(e.target.value)}
                  onKeyDown={e => e.key === "Enter" && handleCreateCollection()}
                  data-testid="input-new-collection-name"
                />
                <Textarea
                  placeholder="Description (optional)"
                  value={newColDesc}
                  onChange={e => setNewColDesc(e.target.value)}
                  rows={2}
                  data-testid="input-new-collection-desc"
                />
                <Button
                  onClick={handleCreateCollection}
                  disabled={!newColName.trim() || createCollection.isPending}
                  data-testid="button-create-collection"
                >
                  <Plus className="w-4 h-4 mr-2" />
                  Create Collection
                </Button>
              </CardContent>
            </Card>

            {collectionsLoading ? (
              <div className="space-y-3">
                {[1, 2, 3].map(i => <Skeleton key={i} className="h-20 w-full" />)}
              </div>
            ) : collections && collections.length > 0 ? (
              <div className="space-y-3">
                {collections.map(col => (
                  <Card key={col.id} data-testid={`card-collection-${col.id}`}>
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <h3 className="font-medium" data-testid={`text-collection-name-${col.id}`}>{col.name}</h3>
                            <Badge variant="secondary" className="text-xs">
                              {col.recordingCount} {col.recordingCount === 1 ? "recording" : "recordings"}
                            </Badge>
                          </div>
                          {col.description && (
                            <p className="text-sm text-muted-foreground mt-1">{col.description}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <Link href={`/timeline?collectionId=${col.id}`}>
                            <Button size="sm" variant="outline" data-testid={`button-view-collection-${col.id}`}>
                              <BookOpen className="w-3.5 h-3.5 mr-1" />
                              View
                            </Button>
                          </Link>
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => {
                              setEditingCollection(col);
                              setEditColName(col.name);
                              setEditColDesc(col.description || "");
                            }}
                            data-testid={`button-edit-collection-${col.id}`}
                          >
                            <Edit2 className="w-4 h-4" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => handleDeleteCollection(col.id, col.name)}
                            data-testid={`button-delete-collection-${col.id}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            ) : (
              <Card className="border-dashed">
                <CardContent className="p-8 text-center">
                  <FolderOpen className="w-10 h-10 mx-auto text-muted-foreground mb-3" />
                  <p className="text-muted-foreground">No collections yet. Create one to group your recordings.</p>
                </CardContent>
              </Card>
            )}
          </TabsContent>

          {/* Tags Tab */}
          <TabsContent value="tags" className="space-y-4 mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Create Tag</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <Input
                  placeholder="Tag name"
                  value={newTagName}
                  onChange={e => setNewTagName(e.target.value)}
                  onKeyDown={e => e.key === "Enter" && handleCreateTag()}
                  data-testid="input-new-tag-name"
                />
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground">Color</p>
                  <div className="flex flex-wrap gap-2">
                    {TAG_COLORS.map(c => (
                      <button
                        key={c}
                        className={`w-7 h-7 rounded-full border-2 transition-all ${newTagColor === c ? "border-foreground scale-110" : "border-transparent"}`}
                        style={{ backgroundColor: c }}
                        onClick={() => setNewTagColor(c)}
                        data-testid={`button-color-${c.replace("#", "")}`}
                      />
                    ))}
                  </div>
                </div>
                <Button
                  onClick={handleCreateTag}
                  disabled={!newTagName.trim() || createTag.isPending}
                  data-testid="button-create-tag"
                >
                  <Plus className="w-4 h-4 mr-2" />
                  Create Tag
                </Button>
              </CardContent>
            </Card>

            {tagsLoading ? (
              <div className="space-y-3">
                {[1, 2, 3].map(i => <Skeleton key={i} className="h-14 w-full" />)}
              </div>
            ) : tags && tags.length > 0 ? (
              <div className="flex flex-wrap gap-3">
                {tags.map(tag => (
                  <div
                    key={tag.id}
                    className="flex items-center gap-2 px-3 py-1.5 rounded-full border bg-background"
                    data-testid={`chip-tag-${tag.id}`}
                  >
                    <div className="w-3 h-3 rounded-full" style={{ backgroundColor: tag.color }} />
                    <span className="text-sm font-medium">{tag.name}</span>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="w-5 h-5"
                      onClick={() => {
                        setEditingTag(tag);
                        setEditTagName(tag.name);
                        setEditTagColor(tag.color);
                      }}
                      data-testid={`button-edit-tag-${tag.id}`}
                    >
                      <Edit2 className="w-3 h-3" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="w-5 h-5"
                      onClick={() => handleDeleteTag(tag.id, tag.name)}
                      data-testid={`button-delete-tag-${tag.id}`}
                    >
                      <X className="w-3 h-3" />
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <Card className="border-dashed">
                <CardContent className="p-8 text-center">
                  <Tag className="w-10 h-10 mx-auto text-muted-foreground mb-3" />
                  <p className="text-muted-foreground">No tags yet. Create tags to categorize your recordings.</p>
                </CardContent>
              </Card>
            )}
          </TabsContent>
        </Tabs>
      </div>

      {/* Edit Collection Dialog */}
      {editingCollection && (
        <Dialog open={true} onOpenChange={() => setEditingCollection(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Edit Collection</DialogTitle>
            </DialogHeader>
            <div className="space-y-3">
              <Input
                value={editColName}
                onChange={e => setEditColName(e.target.value)}
                placeholder="Collection name"
                data-testid="input-edit-collection-name"
              />
              <Textarea
                value={editColDesc}
                onChange={e => setEditColDesc(e.target.value)}
                placeholder="Description (optional)"
                rows={2}
                data-testid="input-edit-collection-desc"
              />
              <div className="flex gap-2">
                <Button onClick={handleUpdateCollection} disabled={!editColName.trim() || updateCollection.isPending} data-testid="button-save-collection">
                  Save
                </Button>
                <Button variant="outline" onClick={() => setEditingCollection(null)}>Cancel</Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* Edit Tag Dialog */}
      {editingTag && (
        <Dialog open={true} onOpenChange={() => setEditingTag(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Edit Tag</DialogTitle>
            </DialogHeader>
            <div className="space-y-3">
              <Input
                value={editTagName}
                onChange={e => setEditTagName(e.target.value)}
                placeholder="Tag name"
                data-testid="input-edit-tag-name"
              />
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">Color</p>
                <div className="flex flex-wrap gap-2">
                  {TAG_COLORS.map(c => (
                    <button
                      key={c}
                      className={`w-7 h-7 rounded-full border-2 transition-all ${editTagColor === c ? "border-foreground scale-110" : "border-transparent"}`}
                      style={{ backgroundColor: c }}
                      onClick={() => setEditTagColor(c)}
                    />
                  ))}
                </div>
              </div>
              <div className="flex gap-2">
                <Button onClick={handleUpdateTag} disabled={!editTagName.trim() || updateTag.isPending} data-testid="button-save-tag">
                  Save
                </Button>
                <Button variant="outline" onClick={() => setEditingTag(null)}>Cancel</Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
