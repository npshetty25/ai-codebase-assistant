import { useState, useEffect, useRef, useCallback } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { io, Socket } from 'socket.io-client';
import { chatAPI, projectsAPI } from '../services/api';
import { useAuth } from '../context/useAuth';
import { SERVER_URL } from '../config';
import Markdown from '../components/Markdown';
import CodePeek from '../components/CodePeek';
import { SourceList, StreamingCursor } from '../components/project/AskTab';
import type { ChatMessage, ChatSource, CodeLocation } from '../types';

interface OnlineUser {
  id: string;
  name: string;
}

/** An AI answer still being written; replaced by the saved message when done. */
interface AiStream {
  streamId: string;
  content: string;
  sources: ChatSource[];
}

const AI_PREFIX = /^@ai\b\s*/i;

export default function ChatPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [projectName, setProjectName] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [askAI, setAskAI] = useState(true);
  const [loading, setLoading] = useState(true);
  const [typingUsers, setTypingUsers] = useState<OnlineUser[]>([]);
  const [activeUsers, setActiveUsers] = useState<OnlineUser[]>([]);
  const [connected, setConnected] = useState(false);
  const [aiThinking, setAiThinking] = useState(false);
  const [streams, setStreams] = useState<AiStream[]>([]);
  const [removed, setRemoved] = useState(false);
  const [notice, setNotice] = useState('');
  // The citation open beside the chat, if any
  const [peek, setPeek] = useState<CodeLocation | null>(null);
  const closePeek = useCallback(() => setPeek(null), []);
  const socketRef = useRef<Socket | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, aiThinking, streams, scrollToBottom]);

  // Load project name and chat history
  useEffect(() => {
    if (!projectId) return;
    projectsAPI.get(projectId).then((res) => setProjectName(res.data.data.project.name)).catch(() => {});
    chatAPI
      .history(projectId)
      .then((res) => setMessages(res.data.data.messages))
      .catch((err) => console.error('Failed to load chat history:', err))
      .finally(() => setLoading(false));
  }, [projectId]);

  // Socket.io connection
  useEffect(() => {
    if (!projectId || !user) return;

    // The auth cookie is sent with the handshake
    // No URL: the page's own server
    const socket = io(SERVER_URL || undefined, { withCredentials: true });
    socketRef.current = socket;

    const systemMessage = (content: string) =>
      setMessages((prev) => [
        ...prev,
        { sender: 'system', senderName: 'System', content, type: 'system', createdAt: new Date().toISOString() },
      ]);

    socket.on('connect', () => {
      setConnected(true);
      socket.emit('chat:join', projectId);
    });
    socket.on('disconnect', () => {
      setConnected(false);
      setStreams([]); // their deltas won't reach us any more
    });

    socket.on('chat:message', (msg: ChatMessage) => {
      if (msg.streamId) setStreams((prev) => prev.filter((s) => s.streamId !== msg.streamId));
      setMessages((prev) => [...prev, msg]);
    });

    // ── Streamed AI answers ──
    const upsertStream = (streamId: string, fn: (s: AiStream) => AiStream) =>
      setStreams((prev) => {
        const existing = prev.find((s) => s.streamId === streamId);
        if (!existing) return [...prev, fn({ streamId, content: '', sources: [] })];
        return prev.map((s) => (s.streamId === streamId ? fn(s) : s));
      });

    socket.on('chat:ai-start', (data: { streamId: string; sources: ChatSource[] }) =>
      upsertStream(data.streamId, (s) => ({ ...s, sources: data.sources }))
    );
    socket.on('chat:ai-delta', (data: { streamId: string; text: string }) =>
      upsertStream(data.streamId, (s) => ({ ...s, content: s.content + data.text }))
    );

    // On (re)joining: who's online, and answers being written right now (text so far)
    socket.on('chat:room-info', (data: { activeUsers: OnlineUser[]; streams?: AiStream[] }) => {
      setActiveUsers(data.activeUsers);
      if (data.streams) setStreams(data.streams);
    });

    socket.on('chat:user-joined', (data: { userName: string; activeUsers: OnlineUser[] }) => {
      setActiveUsers(data.activeUsers);
      systemMessage(`${data.userName} joined the chat`);
    });

    socket.on('chat:user-left', (data: { userId: string; userName: string; activeUsers?: OnlineUser[] }) => {
      if (data.activeUsers) setActiveUsers(data.activeUsers);
      setTypingUsers((prev) => prev.filter((u) => u.id !== data.userId));
      systemMessage(`${data.userName} left the chat`);
    });

    socket.on('chat:typing', (data: { userId: string; userName: string }) =>
      setTypingUsers((prev) =>
        prev.some((u) => u.id === data.userId) ? prev : [...prev, { id: data.userId, name: data.userName }]
      )
    );

    socket.on('chat:stop-typing', (data: { userId: string }) =>
      setTypingUsers((prev) => prev.filter((u) => u.id !== data.userId))
    );

    socket.on('chat:ai-thinking', (data: { thinking: boolean }) => setAiThinking(data.thinking));

    socket.on('chat:ai-error', (data: { message: string; streamId?: string }) => {
      if (data.streamId) setStreams((prev) => prev.filter((s) => s.streamId !== data.streamId));
      setNotice(data.message);
    });
    socket.on('chat:error', (data: { message: string }) => setNotice(data.message));

    // Removed from the project (or it was deleted) while the chat was open
    socket.on('chat:removed', (data: { message: string }) => {
      setRemoved(true);
      setStreams([]);
      setNotice(data.message);
      socket.disconnect();
    });

    return () => {
      socket.emit('chat:leave', projectId);
      socket.disconnect();
    };
  }, [projectId, user]);

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || !projectId || !socketRef.current) return;

    const content = askAI && !AI_PREFIX.test(text) ? `@ai ${text}` : text;
    setNotice('');
    setInput('');
    socketRef.current.emit('chat:message', { projectId, content });
    socketRef.current.emit('chat:stop-typing', projectId);
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
  };

  const handleTyping = () => {
    if (!socketRef.current || !projectId) return;
    socketRef.current.emit('chat:typing', projectId);
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => {
      socketRef.current?.emit('chat:stop-typing', projectId);
    }, 2000);
  };

  const openInProject = (loc: CodeLocation) => {
    const p = new URLSearchParams({ tab: 'files', file: loc.path });
    if (loc.startLine) p.set('lines', `${loc.startLine}-${loc.endLine ?? loc.startLine}`);
    navigate(`/project/${projectId}?${p.toString()}`);
  };

  const formatTime = (iso: string) =>
    new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="pt-16 h-screen flex flex-col bg-surface-900">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-3 bg-surface-800/80 backdrop-blur-sm border-b border-gray-800">
        <div className="flex items-center gap-3 min-w-0">
          <Link to={`/project/${projectId}`} className="text-sm text-gray-400 hover:text-brand-400 shrink-0">
            ← {projectName || 'Project'}
          </Link>
          <span className="text-gray-700">/</span>
          <h2 className="text-sm font-semibold text-white">Team Chat</h2>
          <div className={`w-2 h-2 rounded-full ${connected ? 'bg-green-400' : 'bg-red-400'}`} />
          <span className="text-xs text-gray-500">{connected ? 'Connected' : 'Disconnected'}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-gray-500">{activeUsers.length} online</span>
          <div className="flex -space-x-1.5">
            {activeUsers.slice(0, 5).map((u) => (
              <div
                key={u.id}
                title={u.name}
                className="w-6 h-6 rounded-full bg-gradient-to-br from-brand-400 to-purple-500 border-2 border-surface-800 flex items-center justify-center text-[10px] text-white font-bold"
              >
                {u.name.charAt(0).toUpperCase()}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex">
      <div className="flex-1 min-w-0 flex flex-col">
      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
        {loading ? (
          <div className="flex items-center justify-center h-full">
            <div className="w-6 h-6 border-2 border-brand-500 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center">
            <div className="text-5xl mb-4 opacity-30">💬</div>
            <h3 className="text-lg font-semibold text-gray-400 mb-1">No messages yet</h3>
            <p className="text-sm text-gray-600 max-w-sm">
              Discuss this codebase with your team. With "Ask AI" on (or by starting a message with
              <code className="mx-1 text-gray-400">@ai</code>), the AI answers in the chat for everyone.
            </p>
          </div>
        ) : (
          messages.map((msg, i) => {
            const isAI = msg.type === 'ai';
            const isOwnMessage = !isAI && msg.sender === user?.id;

            if (msg.type === 'system') {
              return (
                <div key={msg._id ?? i} className="text-center">
                  <span className="text-xs text-gray-600 bg-surface-800/50 px-3 py-1 rounded-full">{msg.content}</span>
                </div>
              );
            }

            const askedAI = !isAI && AI_PREFIX.test(msg.content);
            const text = askedAI ? msg.content.replace(AI_PREFIX, '') : msg.content;

            return (
              <div key={msg._id ?? i} className={`flex ${isOwnMessage ? 'justify-end' : 'justify-start'}`}>
                <div className={isAI ? 'max-w-[85%] w-full' : 'max-w-[70%]'}>
                  {!isOwnMessage && (
                    <div className="flex items-center gap-2 mb-1">
                      <div
                        className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] text-white font-bold ${
                          isAI ? 'bg-gradient-to-br from-emerald-400 to-cyan-500' : 'bg-gradient-to-br from-brand-400 to-purple-500'
                        }`}
                      >
                        {isAI ? '🤖' : msg.senderName?.charAt(0)?.toUpperCase()}
                      </div>
                      <span className="text-xs font-medium text-gray-400">{isAI ? 'AI Assistant' : msg.senderName}</span>
                    </div>
                  )}

                  <div
                    className={`rounded-2xl px-4 py-2.5 ${
                      isOwnMessage
                        ? 'bg-brand-600 text-white rounded-br-md'
                        : isAI
                        ? 'bg-emerald-500/10 border border-emerald-500/20 text-gray-200 rounded-bl-md'
                        : 'bg-surface-700 text-gray-200 rounded-bl-md'
                    }`}
                  >
                    {askedAI && (
                      <span className="inline-block text-[10px] font-semibold uppercase tracking-wide bg-black/20 rounded px-1.5 py-0.5 mb-1">
                        asked AI
                      </span>
                    )}
                    {msg.metadata?.codeSnippet && (
                      <pre className="text-xs font-mono bg-black/20 rounded-lg p-2 mb-2 overflow-x-auto">
                        {msg.metadata.codeSnippet}
                      </pre>
                    )}
                    {isAI ? (
                      <>
                        <Markdown onCitation={(path, startLine, endLine) => setPeek({ path, startLine, endLine })}>
                          {text}
                        </Markdown>
                        {msg.metadata?.sources && msg.metadata.sources.length > 0 && (
                          <SourceList sources={msg.metadata.sources} onOpen={setPeek} />
                        )}
                      </>
                    ) : (
                      <p className="text-sm leading-relaxed whitespace-pre-wrap">{text}</p>
                    )}
                  </div>

                  <div className={`text-[10px] text-gray-600 mt-1 ${isOwnMessage ? 'text-right' : ''}`}>
                    {formatTime(msg.createdAt)}
                  </div>
                </div>
              </div>
            );
          })
        )}

        {streams
          .filter((s) => s.content)
          .map((s) => (
            <div key={s.streamId} className="flex justify-start">
              <div className="max-w-[85%] w-full">
                <div className="flex items-center gap-2 mb-1">
                  <div className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] bg-gradient-to-br from-emerald-400 to-cyan-500">🤖</div>
                  <span className="text-xs font-medium text-gray-400">AI Assistant</span>
                </div>
                <div className="rounded-2xl rounded-bl-md px-4 py-2.5 bg-emerald-500/10 border border-emerald-500/20 text-gray-200">
                  <Markdown streaming onCitation={(path, startLine, endLine) => setPeek({ path, startLine, endLine })}>
                    {s.content}
                  </Markdown>
                  <StreamingCursor />
                </div>
              </div>
            </div>
          ))}

        {aiThinking && streams.every((s) => !s.content) && (
          <div className="flex items-center gap-2 text-xs text-emerald-400/80">
            <span className="w-5 h-5 rounded-full bg-gradient-to-br from-emerald-400 to-cyan-500 flex items-center justify-center text-[10px]">🤖</span>
            AI Assistant is reading the code…
          </div>
        )}

        {typingUsers.length > 0 && (
          <div className="flex items-center gap-2 text-xs text-gray-500">
            <div className="flex gap-1">
              <div className="w-1.5 h-1.5 bg-gray-500 rounded-full animate-bounce [animation-delay:0ms]" />
              <div className="w-1.5 h-1.5 bg-gray-500 rounded-full animate-bounce [animation-delay:150ms]" />
              <div className="w-1.5 h-1.5 bg-gray-500 rounded-full animate-bounce [animation-delay:300ms]" />
            </div>
            {typingUsers.map((u) => u.name).join(', ')} {typingUsers.length === 1 ? 'is' : 'are'} typing…
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="px-6 py-4 bg-surface-800/80 backdrop-blur-sm border-t border-gray-800">
        {notice && (
          <div className="max-w-4xl mx-auto mb-2 bg-red-500/10 border border-red-500/30 text-red-400 text-sm rounded-lg px-4 py-2 flex justify-between gap-4">
            <span>{notice}</span>
            {removed ? (
              <Link to="/dashboard" className="text-red-300 hover:text-white shrink-0">Back to projects →</Link>
            ) : (
              <button onClick={() => setNotice('')} className="text-red-300 hover:text-white">✕</button>
            )}
          </div>
        )}
        <form onSubmit={handleSend} className={`flex items-center gap-3 max-w-4xl mx-auto ${removed ? 'hidden' : ''}`}>
          <label className="flex items-center gap-2 text-xs text-gray-400 select-none cursor-pointer shrink-0" title="Send your message to the AI too">
            <input type="checkbox" checked={askAI} onChange={(e) => setAskAI(e.target.checked)} className="accent-emerald-500" />
            Ask AI
          </label>
          <input
            type="text"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              handleTyping();
            }}
            placeholder={askAI ? 'Ask the AI about the codebase…' : 'Message your team…'}
            className="input-field flex-1"
            disabled={!connected}
          />
          <button
            type="submit"
            disabled={!input.trim() || !connected}
            className="btn-primary px-4 py-2.5 disabled:opacity-40 disabled:cursor-not-allowed"
            aria-label="Send"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
              <path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z" />
            </svg>
          </button>
        </form>
      </div>
      </div>

      {peek && projectId && (
        // Beside the chat on wide screens; over it on narrow ones
        <div className="fixed inset-0 z-40 bg-black/70 p-3 pt-20 lg:static lg:z-auto lg:bg-transparent lg:pt-3 lg:w-1/2 lg:max-w-3xl lg:border-l lg:border-gray-800 min-h-0">
          <CodePeek projectId={projectId} location={peek} onClose={closePeek} onOpenInFiles={openInProject} />
        </div>
      )}
      </div>
    </div>
  );
}
