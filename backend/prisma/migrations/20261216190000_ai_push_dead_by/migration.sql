-- 删帖标死来源：walk=走查行断流(可被走查自愈撤标) / probe=XHS直连探活(权威,自愈不撤销)
ALTER TABLE "PartnerPushNote" ADD COLUMN "deadBy" TEXT;
