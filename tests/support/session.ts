import session from "express-session";
// Keep actual signed cookies/session middleware; only persistence is disposable.
export default function connectPg() { return session.MemoryStore; }
