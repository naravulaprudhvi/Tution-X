const http = require("node:http");
const config = require("./config");
const {handleRequest} = require("./app");

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    console.error("Unhandled server error:", err);
    if (!res.writableEnded) {
      res.writeHead(500, {"Content-Type": "application/json"});
      res.end(JSON.stringify({ok: false, error: {code: "internal", message: "Internal error"}}));
    }
  });
});

server.listen(config.PORT, "127.0.0.1", () => {
  console.log(`Tution X Node/Supabase server listening on http://127.0.0.1:${config.PORT}`);
});
