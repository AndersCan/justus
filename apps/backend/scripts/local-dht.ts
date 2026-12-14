import createTestnet from "hyperdht/testnet.js";

/**
 * Local DHT for deterministic dev/test, with no public bootstrap. Usage: node apps/backend/scripts/local-dht.ts [port=49737]. A 3-node testnet whose first node is on port; a lone bootstrapper stores no announces, so peers never find each other (#200). Real-swarm tests: apps/backend/test/real-peers.ts.
 */

const port = Number(process.argv[2]) || 49737;
// 5, not 3: a joiner's holepuncher NAT-samples 3+ routing-table nodes, and a
// peer's table never holds the bootstrap node. On a 3-node net a peer that has
// not announced yet (the album creator, idle since boot) knows 2 nodes, its
// NAT stays UNKNOWN, and the server aborts every holepunch from a joiner in a
// separate process ("connection timed out", A sees nothing) until its table
// happens to grow (#200). The real DHT has thousands of nodes; this is a
// small-net artifact.
const testnet = await createTestnet(5, { host: "127.0.0.1", port });
const addr = testnet.nodes[0].address();
console.log(`local DHT bootstrap bound to ${addr.host}:${addr.port}`);
const shutdown = () => {
  void testnet.destroy().then(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
