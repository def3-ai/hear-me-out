import { useState, useRef, useEffect } from "react";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocation } from "wouter";
import { Brain, Send, X, BookOpen, ChevronRight, MessageSquare, Loader2 } from "lucide-react";

interface Message {
  role: "user" | "assistant";
  content: string;
  citations?: { id: number; title: string }[];
}

export default function AskPage() {
  const { isAuthenticated, login } = useAuth();
  const [, setLocation] = useLocation();
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  if (!isAuthenticated) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <div className="w-20 h-20 rounded-full bg-muted flex items-center justify-center mb-6">
          <Brain className="w-10 h-10 text-muted-foreground" />
        </div>
        <h2 className="text-2xl font-bold mb-2">Ask My Memories</h2>
        <p className="text-muted-foreground mb-6">Sign in to ask questions about your recordings</p>
        <Button size="lg" onClick={() => login()} data-testid="button-login-ask">Sign In</Button>
      </div>
    );
  }

  const handleSend = async () => {
    const question = input.trim();
    if (!question || isStreaming) return;

    const userMessage: Message = { role: "user", content: question };
    const updatedMessages = [...messages, userMessage];
    setMessages(updatedMessages);
    setInput("");
    setIsStreaming(true);

    const assistantMessage: Message = { role: "assistant", content: "" };
    setMessages(prev => [...prev, assistantMessage]);

    try {
      const response = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          question,
          conversationHistory: messages.map(m => ({ role: m.role, content: m.content })),
        }),
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        setMessages(prev => {
          const updated = [...prev];
          updated[updated.length - 1] = { role: "assistant", content: err.answer || "Sorry, something went wrong. Please try again." };
          return updated;
        });
        setIsStreaming(false);
        return;
      }

      const contentType = response.headers.get("Content-Type") || "";
      if (!contentType.includes("text/event-stream")) {
        const data = await response.json();
        setMessages(prev => {
          const updated = [...prev];
          updated[updated.length - 1] = { role: "assistant", content: data.answer || "", citations: data.citations };
          return updated;
        });
        setIsStreaming(false);
        return;
      }

      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let citations: { id: number; title: string }[] | undefined;
      let accumulated = "";
      let lineBuffer = "";

      const processLine = (line: string) => {
        if (!line.startsWith("data: ")) return;
        try {
          const parsed = JSON.parse(line.slice(6));
          if (parsed.citations) {
            citations = parsed.citations;
          } else if (parsed.content) {
            accumulated += parsed.content;
            setMessages(prev => {
              const updated = [...prev];
              updated[updated.length - 1] = { role: "assistant", content: accumulated, citations };
              return updated;
            });
          } else if (parsed.done) {
            setMessages(prev => {
              const updated = [...prev];
              updated[updated.length - 1] = { ...updated[updated.length - 1], citations };
              return updated;
            });
          }
        } catch {
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          if (lineBuffer) processLine(lineBuffer);
          break;
        }
        lineBuffer += decoder.decode(value, { stream: true });
        const lines = lineBuffer.split("\n");
        lineBuffer = lines.pop() ?? "";
        for (const line of lines) processLine(line);
      }
    } catch (error) {
      console.error("Ask error:", error);
      setMessages(prev => {
        const updated = [...prev];
        updated[updated.length - 1] = { role: "assistant", content: "Sorry, something went wrong. Please try again." };
        return updated;
      });
    } finally {
      setIsStreaming(false);
      inputRef.current?.focus();
    }
  };

  const suggestedQuestions = [
    "What are my earliest memories?",
    "What places have I talked about?",
    "Who are the people I mention most?",
    "What were my biggest challenges?",
  ];

  return (
    <div className="flex-1 flex flex-col max-w-3xl mx-auto w-full p-4 gap-4">
      <div className="flex items-center gap-3 pt-2">
        <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center">
          <Brain className="w-5 h-5 text-primary" />
        </div>
        <div>
          <h1 className="text-xl font-bold tracking-tight">Ask My Memories</h1>
          <p className="text-sm text-muted-foreground">Ask questions grounded in your own recordings</p>
        </div>
      </div>

      <div className="flex-1 overflow-auto space-y-4 min-h-0" style={{ minHeight: "300px" }}>
        {messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center gap-6 py-12">
            <div className="w-16 h-16 rounded-full bg-muted flex items-center justify-center">
              <MessageSquare className="w-8 h-8 text-muted-foreground" />
            </div>
            <div>
              <p className="font-medium mb-1">Ask anything about your memories</p>
              <p className="text-sm text-muted-foreground">Your answers are grounded in your own recordings</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full max-w-md">
              {suggestedQuestions.map((q, i) => (
                <button
                  key={i}
                  onClick={() => setInput(q)}
                  className="text-left px-3 py-2 text-sm border rounded-lg hover:bg-muted/50 transition-colors"
                  data-testid={`button-suggested-${i}`}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg, i) => (
            <div key={i} className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[85%] space-y-2 ${msg.role === "user" ? "items-end" : "items-start"} flex flex-col`}>
                <div
                  className={`px-4 py-3 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap ${
                    msg.role === "user"
                      ? "bg-primary text-primary-foreground rounded-tr-sm"
                      : "bg-muted rounded-tl-sm"
                  }`}
                  data-testid={`msg-${msg.role}-${i}`}
                >
                  {msg.content || (isStreaming && i === messages.length - 1 ? (
                    <span className="flex items-center gap-2 text-muted-foreground">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      Thinking...
                    </span>
                  ) : "")}
                </div>
                {msg.citations && msg.citations.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {msg.citations.map(c => (
                      <button
                        key={c.id}
                        onClick={() => setLocation(`/timeline?id=${c.id}`)}
                        className="flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-primary/10 text-primary hover:bg-primary/20 transition-colors"
                        data-testid={`citation-${c.id}`}
                      >
                        <BookOpen className="w-3 h-3" />
                        {c.title}
                        <ChevronRight className="w-3 h-3" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))
        )}
        {messages.length > 0 && !isStreaming && (
          <Button
            variant="ghost"
            size="sm"
            className="mx-auto flex items-center gap-1 text-muted-foreground hover:text-foreground"
            onClick={() => setMessages([])}
            data-testid="button-clear-chat"
          >
            <X className="w-3 h-3" />
            Clear conversation
          </Button>
        )}
        <div ref={bottomRef} />
      </div>

      <div className="flex gap-2 pb-2">
        <Input
          ref={inputRef}
          placeholder="Ask about your memories..."
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === "Enter" && !e.shiftKey && handleSend()}
          disabled={isStreaming}
          className="flex-1"
          data-testid="input-ask"
        />
        <Button onClick={handleSend} disabled={!input.trim() || isStreaming} data-testid="button-send-ask">
          {isStreaming ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
        </Button>
      </div>
    </div>
  );
}
