 const { Router } = require("express")



 const transactionRoutes = Router();

 /**
  * - POST /api/transactions
  * - Create a new transaction
  * - Protected route
  */
 transactionRoutes.post("/", authMiddleware.authMiddleware, transactionController.createTransactionController)
  

 /**
  * POST/api/transactions/system/initial-funds
  * - Create initial funds for the system account
  */
    transactionRoutes.post("/system/initial-funds", authMiddleware.authSystemUserMiddleware, transactionController.createInitialFundsController)

module.exports = transactionRoutes;