import {useQuery} from '@tanstack/react-query';
import {useEffect, useState} from 'react';
import {AppState} from 'react-native';
import {SOCKET_URL, api} from './api';
import {client} from './queries';
import type {Message} from './types';

export type Chat = {messages: Message[]; blocked: boolean; readOnly?: boolean};
export const chatKey = (id: string) => ['chat', id];

/** The socket only says "refresh". Slow polling covers the time it is down. */
export function useChat(id: string, enabled: boolean) {
  const [live, setLive] = useState(false);
  const chat = useQuery({
    queryKey: chatKey(id), queryFn: () => api<Chat>('messages', {id}), enabled,
    refetchInterval: live ? false : 5000, staleTime: 0,
  });
  const writable = enabled && chat.isSuccess && !chat.data.readOnly;

  useEffect(() => {
    if (!writable) return;
    let closed = false, attempt = 0;
    let socket: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => void client.invalidateQueries({queryKey: chatKey(id)});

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
      try {({ticket} = await api<{ticket: string}>('ticket', {id}));}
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
  }, [id, writable]);

  return chat;
}
