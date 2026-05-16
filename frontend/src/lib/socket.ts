// Socket.IO 客户端工厂

import { io, Socket } from "socket.io-client";

let socket: Socket | null = null;

export function getSocket(): Socket {
  if (socket) return socket;

  const wsUrl = process.env.NEXT_PUBLIC_WS_URL?.trim() || "http://127.0.0.1:3001";
  socket = io(wsUrl, {
    transports: ["polling", "websocket"]
  });

  return socket;
}

export function disconnectSocket(): void {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}
