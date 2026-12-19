"use client"

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart"
import { Area, AreaChart, Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts"

interface Wallet {
  id: string
  address: string
  name: string
  totalStaked: number
  totalRewards: number
  unstaking: number
  validators: number
}

interface DashboardChartsProps {
  wallets: Wallet[]
}

export function DashboardCharts({ wallets }: DashboardChartsProps) {
  // Mock historical data
  const stakingHistory = [
    { date: "Jan", totalStaked: 18000, rewards: 1200 },
    { date: "Feb", totalStaked: 19500, rewards: 1350 },
    { date: "Mar", totalStaked: 21000, rewards: 1500 },
    { date: "Apr", totalStaked: 22800, rewards: 1680 },
    { date: "May", totalStaked: 24170, rewards: 1920 },
    { date: "Jun", totalStaked: 24170, rewards: 1920 },
  ]

  const walletData = wallets.map((wallet) => ({
    name: wallet.name,
    staked: wallet.totalStaked,
    rewards: wallet.totalRewards,
  }))

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <Card className="rounded-[28px] border-[rgba(232,236,244,0.08)] bg-[#151921] shadow-[0_20px_55px_rgba(4,6,10,0.34)] transition-all duration-200 hover:border-[rgba(232,236,244,0.16)]">
        <CardHeader>
          <CardTitle className="font-display text-[#F3F1EC]">Staking History</CardTitle>
          <CardDescription className="text-[#A6ADBC]">Your total staked amount and rewards over time</CardDescription>
        </CardHeader>
        <CardContent>
          <ChartContainer
            config={{
              totalStaked: {
                label: "Total Staked",
                color: "#4FD1C5",
              },
              rewards: {
                label: "Rewards",
                color: "#E6B85C",
              },
            }}
            className="h-[300px]"
          >
            <AreaChart data={stakingHistory}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(232,236,244,0.08)" vertical={false} />
              <XAxis dataKey="date" tick={{ fill: "#6E7687", fontSize: 11 }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fill: "#6E7687", fontSize: 11 }} axisLine={false} tickLine={false} />
              <ChartTooltip content={<ChartTooltipContent className="border-[rgba(232,236,244,0.14)] bg-[#1B202A] text-[#F3F1EC]" />} />
              <Area
                type="monotone"
                dataKey="totalStaked"
                stackId="1"
                stroke="var(--color-totalStaked)"
                fill="var(--color-totalStaked)"
                fillOpacity={0.28}
              />
              <Area
                type="monotone"
                dataKey="rewards"
                stackId="1"
                stroke="var(--color-rewards)"
                fill="var(--color-rewards)"
                fillOpacity={0.4}
              />
            </AreaChart>
          </ChartContainer>
        </CardContent>
      </Card>

      <Card className="rounded-[28px] border-[rgba(232,236,244,0.08)] bg-[#151921] shadow-[0_20px_55px_rgba(4,6,10,0.34)] transition-all duration-200 hover:border-[rgba(232,236,244,0.16)]">
        <CardHeader>
          <CardTitle className="font-display text-[#F3F1EC]">Wallet Distribution</CardTitle>
          <CardDescription className="text-[#A6ADBC]">Staked amount and rewards by wallet</CardDescription>
        </CardHeader>
        <CardContent>
          <ChartContainer
            config={{
              staked: {
                label: "Staked",
                color: "#E6B85C",
              },
              rewards: {
                label: "Rewards",
                color: "#4FD1C5",
              },
            }}
            className="h-[300px]"
          >
            <BarChart data={walletData}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(232,236,244,0.08)" vertical={false} />
              <XAxis dataKey="name" tick={{ fill: "#6E7687", fontSize: 11 }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fill: "#6E7687", fontSize: 11 }} axisLine={false} tickLine={false} />
              <ChartTooltip content={<ChartTooltipContent className="border-[rgba(232,236,244,0.14)] bg-[#1B202A] text-[#F3F1EC]" />} />
              <Bar dataKey="staked" fill="var(--color-staked)" radius={[4, 4, 0, 0]} />
              <Bar dataKey="rewards" fill="var(--color-rewards)" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ChartContainer>
        </CardContent>
      </Card>
    </div>
  )
}
