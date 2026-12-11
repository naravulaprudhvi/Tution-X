const {handleApiRequest} = require("../../../backend/server/app");

module.exports = async (req, res) => {
  await handleApiRequest(req, res);
};
