const {handleApiRequest} = require("../backend/server/app");

module.exports = async (req, res) => {
  await handleApiRequest(req, res);
};

// Keep raw body stream unconsumed so signature verification and JSON parsing remain reliable.
module.exports.config = {
  api: {
    bodyParser: false
  }
};
