const transactionModel = require("../models/transaction.model")
const ledgerModel = require("../models/ledger.model")
const emailService = require("../services/email.service")
const mongoose = require("mongoose")
const accountModel = require("../models/account.model")

/**
 * Create a new transaction
 * THE 10-STEP TRANSFER FLOW:
 * 1. Validate request
 * 2. Validate idempotency key
 * 3. check account status
 * 4. check sender balance from ledger
 * 5. create transaction (PENDING)
 * 6.Create DEBIT ledger entry
 * 7. Create CREDIT ledger entry
 * 8.Mark transaction as COMPLETED
 * 9. Commit MongoDB session
 * 10. Send email notif
 */

async function createTransaction(req, res) {

    /**
     * 1. validate request
     */
    const { fromAccount, toAccount, amount , idempotencykey } = req.body

    if (!fromAccount || !toAccount || !amount || !idempotencykey) {
        return res.status(400).json({
            message: "fromAccount, toAccount, amount and idempotencykey are required fields"
        })
    }

    const fromUserAccount = await accountModel.findOne({
        _id: fromAccount,
    })

    const toUserAccount = await accountModel.findOne({
        _id: toAccount,
    })

    if (!fromUserAccount || !toUserAccount) {
        return res.status(400).json({
            message: "Invalid fromAccount or toAccount"
        })
    }

    /**
     * 2. Validate idempotency key
     */

    const isTransactionAlreadyExists = await transactionModel.findOne({
        idempotencykey: idempotencykey
    })

    if (isTransactionAlreadyExists) {
        if (isTransactionAlreadyExists.status === "COMPLETED") {
            return res.status(200).json({
                message: "Transaction already completed",
                transaction: isTransactionAlreadyExists
            })
        }

        if (isTransactionAlreadyExists.status === "PENDING") {
            return res.status(200).json({
                message: "Transaction is still pending",
            })
        }

        if (isTransactionAlreadyExists.status === "FAILED") {
            return res.status(400).json({
                message: "Transaction failed previously, please try again",
            })
        }

        if (isTransactionAlreadyExists.status === "CANCELLED") {
            return res.status(400).json({
                message: "Transaction was cancelled previously, please try again",
            })
        }
}  
 
/**
 * 3. check account status
 */

if (fromUserAccount.status !== "ACTIVE" || toUserAccount.status !== "ACTIVE") {
    return res.status(400).json({
        message: "Both fromAccount and toAccount must be ACTIVE to process transaction"
    })
}

/**
 4. Derice sender balance from ledger
 */
const balance = await fromUserAccount.getBalance()

if (balance < amount) {
    return res.status(400).json({
        message: "Insufficient balance. Current balance is ${balance}. Requested amount is ${amount}"
    })
}

let transaction;
try {


    /**
     * 5. create transaction (PENDING)
     */
    const session = await mongoose.startSession()
    session.startTransaction()

    transaction = (await transactionModel.create([{
        fromAccount,
        toAccount,
        amount,
        idempotencykey,
        status: "PENDING"
    }], { session }))[0]
   
    const debitLedgerEntry = await ledgerModel.create([{
        account: fromAccount,
        amount: amount,
        transaction: transaction._id,
        type: "DEBIT"
    }], { session })

    await (() => {
        return new Promise((resolve) => setTimeout(resolve, 15 * 1000));
    })()

    const creditLedgerEntry = await ledgerModel.create([{
        account: toAccount,
        amount: amount,
        transaction: transaction._id,
        type: "CREDIT"
    }], { session })

    await transactionModel.findOneAndUpdate(
        {_id: transaction._id},
        { status: "COMPLETED" },
        { session }
    )

    await session.commitTransaction()
    session.endSession()
} catch (error) {

    return res.status(500).json({
        message: "Transaction is pending due to some issue, please retry after sometime",
    })

}
/**
 10. Send email notif
 */
await emailService.sendTransactionEmailNotification(req.user.email, req.user.name, amount, toAccount)

return res.status(201).json({
    message: "Transaction completed successfully",
    transaction: transaction
})

}
    

async function createInitialFundsTransaction(req, res){
    const { toAccount, amount, idempotencykey } = req.body

    if (!toAccount || !amount || !idempotencykey) {
        return res.status(400).json({
            message: "toAccount, amount and idempotencykey are required fields"
        })
   }

    const toUserAccount = await accountModel.findOne({
    _id: toAccount,
   })

    if (!toUserAccount) {
        return res.status(400).json({
        message: "Invalid toAccount"
        })
    }
    const fromUserAccount = await accountModel.findOne({
        systemUser: true,
        user: req.user._id
    })

    if(!fromUserAccount) {
        return res.status(400).json({
            message: "System user account not found"
        })
    }

    const session = await mongoose.startSession()
    session.startTransaction()

    const transaction = new transactionModel({
        fromAccount: fromUserAccount._id,
        toAccount,
        amount,
        idempotencykey,
        status: "PENDING"
    })

    const debitLedgerEntry = await ledgerModel.create([{
        account: fromUserAccount._id,
        amount: amount,
        transaction: transaction._id,
        type: "DEBIT"
    }], { session })

    const creditLedgerEntry = await ledgerModel.create([{
        account: toAccount,
        amount: amount,
        transaction: transaction._id,
        type: "CREDIT"
    }], { session })

    transaction.status = "COMPLETED"
    await transaction.save({ session })

    await session.commitTransaction()
    session.endSession()

    return res.status(201).json({
        message: "Initial funds transaction created successfully",
        transaction: transaction

    })
        
}

module.exports = {
    createTransaction,
    createInitialFundsTransaction
}

