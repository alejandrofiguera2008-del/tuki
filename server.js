const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static("public"));
app.get("/healthz", (_, res) => res.send("ok"));

const rooms = {}; // { codigo: { queue, current, playing, pos } }
const getRoom = c => (rooms[c] ||= { queue: [], current: 0, playing: false, pos: 0 });

io.on("connection", socket => {
  const update = fn => {
    const { room } = socket.data || {};
    if (!room) return;
    const r = getRoom(room);
    fn(r);
    io.to(room).emit("state", r);
  };

  socket.on("join", ({ room, name }) => {
    socket.join(room);
    socket.data = { room, name: String(name || "Pana").slice(0, 20) };
    socket.emit("state", getRoom(room));
  });

  socket.on("add", s => update(r => {
    if (!r.queue.some(x => x.id === s.id)) r.queue.push(s);
  }));
  socket.on("remove", i => update(r => {
    r.queue.splice(i, 1);
    if (r.current >= r.queue.length) r.current = Math.max(0, r.queue.length - 1);
  }));
  socket.on("play", ({ playing, pos }) => update(r => { r.playing = playing; r.pos = pos; }));
  socket.on("seek", pos => update(r => { r.pos = pos; }));
  socket.on("jump", i => update(r => { r.current = i; r.pos = 0; r.playing = true; }));

  socket.on("chat", text => {
    const { room, name } = socket.data || {};
    if (room) io.to(room).emit("chat", { name, text: String(text).slice(0, 300) });
  });
});

server.listen(process.env.PORT || 3000, () => console.log("Tuki en marcha"));
