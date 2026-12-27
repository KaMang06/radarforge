import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    // 生产关 query 日志：Prisma query 级日志会打印 SQL（含 SettingKV 密钥值参数），避免密钥落盘日志（密钥零落盘铁律）
    log: process.env.NODE_ENV === "production" ? [] : ["query"],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db