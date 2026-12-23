import {useQuery} from '@tanstack/react-query';
import {useEffect, useState} from 'react';
import {AppState} from 'react-native';
import {ApiError, SOCKET_URL, api} from './api';
import {client} from './queries';
import type {Message} from './types';

export type Chat = {messages: Message[]; blocked?: boolean; readOnly?: boolean};
export const chatKey = (id: string, team = false) => [team ? 'team-chat' : 'chat', id];
/** The server no longer lets this account into the chat, so trying again won't help. */
export const isClosed = (error: unknown) => error instanceof ApiError && error.status === 403;

/** The socket only says "refresh". Slow polling covers the time it is down. Teammate chats use the same socket with `team_` actions. */
export function useChat(id: string, enabled: boolean, team = false) {
  const prefix = team ? 'team_' : '';
  const [live, setLive] = useState(false);
  const chat = useQuery({
    queryKey: chatKey(id, team), queryFn: () => api<Chat>(prefix + 'messages', {id}), enabled,
    refetchInterval: q => live || isClosed(q.state.error) ? false : 5000, staleTime: 0,
  });
  const writable = enabled && chat.isSuccess && !chat.data.readOnly;

  useEffect(() => {
    if (!writable) return;
    let closed = false, attempt = 0;
    let socket: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => void client.invalidateQueries({queryKey: chatKey(id, team)});

    function drop() {
      clearTimeout(timer);
      if (socket) {
        socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
        socket.close();
        socket = null;
      }
      setLive(false);
    }
    function retry() {
      if (closed) return;
      drop();
      timer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** attempt++) + Math.random() * 500);
    }
    async function connect() {
      drop();
      let ticket: string;
      try {({ticket} = await api<{ticket: string}>(prefix + 'ticket', {id}));}
      catch {return retry();}
      if (closed || AppState.currentState === 'background') return;
      const ws = new WebSocket(SOCKET_URL);
      socket = ws;
      ws.onopen = () => ws.send(ticket);
      ws.onmessage = ({data}) => {
        const frame = String(data).trim();
        if (frame === 'ready') {
          attempt = 0;
          setLive(true);
          load();
        } else if (frame === 'refresh') load();
      };
      ws.onclose = ws.onerror = retry;
    }
    connect();
    // iOS suspends sockets in the background, so start clean on return.
    const state = AppState.addEventListener('change', next => {
      if (next === 'active') {
        attempt = 0;
        load();
        connect();
      } else if (next === 'background') drop();
    });
    return () => {
      closed = true;
      state.remove();
      drop();
    };
  }, [id, team, prefix, writable]);

  return chat;
}
