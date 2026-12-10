const {handleApiRequest} = require("../backend/server/app");

module.exports = async (req, res) => {
  await handleApiRequest(req, res);
};

// Keep raw body stream unconsumed so Razorpay webhook HMAC verification receives exact bytes.
module.exports.config = {
  api: {
    bodyParser: false
  }
};
