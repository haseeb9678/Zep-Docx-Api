import database from "../rds/development.json" with { type: "json" };

const isGroupId = id => typeof id === "string" && /^sg-[0-9a-f]{17}$/.test(id);
const isDatabaseRule = (rule, peer) =>
    rule.IpProtocol === "tcp" && rule.FromPort === database.port && rule.ToPort === database.port &&
    rule.UserIdGroupPairs?.length === 1 && rule.UserIdGroupPairs[0].GroupId === peer &&
    (!rule.UserIdGroupPairs[0].UserId || rule.UserIdGroupPairs[0].UserId === database.account) &&
    !rule.IpRanges?.length && !rule.Ipv6Ranges?.length && !rule.PrefixListIds?.length;

export function checkRdsNetwork(lambda, migrationGroupId, awsJson) {
    const { SecurityGroupIds, SubnetIds, Ipv6AllowedForDualStack } = lambda.VpcConfig ?? {};
    const [appGroupId] = SecurityGroupIds ?? [];
    if (SecurityGroupIds?.length !== 1 || !isGroupId(appGroupId) || !isGroupId(migrationGroupId) ||
        new Set([appGroupId, migrationGroupId, database.databaseSecurityGroupId]).size !== 3 ||
        Ipv6AllowedForDualStack !== false || JSON.stringify(SubnetIds) !== JSON.stringify(database.subnetIds)) {
        throw new Error("Expected the approved Lambda VPC groups and subnets.");
    }

    const { DBInstances: [instance] } = awsJson([
        "rds", "describe-db-instances", "--db-instance-identifier", database.instance,
    ]);
    if (instance.DBInstanceStatus !== "available" || instance.Engine !== "postgres" ||
        instance.PubliclyAccessible !== false || instance.DBName !== database.database ||
        instance.CACertificateIdentifier !== database.caIdentifier ||
        instance.Endpoint.Address !== database.host || instance.Endpoint.Port !== database.port ||
        instance.DBSubnetGroup.VpcId !== database.vpcId || instance.VpcSecurityGroups.length !== 1 ||
        instance.VpcSecurityGroups[0].VpcSecurityGroupId !== database.databaseSecurityGroupId) {
        throw new Error("The live RDS instance no longer matches the reviewed private configuration.");
    }

    const { Subnets: subnets } = awsJson(["ec2", "describe-subnets", "--subnet-ids", ...SubnetIds]);
    if (subnets.length !== SubnetIds.length || new Set(subnets.map(subnet => subnet.AvailabilityZone)).size !== SubnetIds.length ||
        subnets.some(subnet => subnet.VpcId !== database.vpcId || subnet.State !== "available" || subnet.AvailableIpAddressCount < 1)) {
        throw new Error("The approved VPC subnets are unavailable.");
    }
    const { RouteTables: tables } = awsJson(["ec2", "describe-route-tables", "--filters", `Name=vpc-id,Values=${database.vpcId}`]);
    const main = tables.find(table => table.Associations.some(association => association.Main));
    for (const subnetId of SubnetIds) {
        const table = tables.find(table => table.Associations.some(association => association.SubnetId === subnetId)) ?? main;
        if (!table?.Routes.some(route => route.GatewayId === "local" && route.State === "active") ||
            table.Routes.some(route => route.NatGatewayId)) {
            throw new Error("The selected subnets must have local VPC routing without a NAT gateway.");
        }
    }

    const { SecurityGroups: groups } = awsJson([
        "ec2", "describe-security-groups", "--group-ids", appGroupId, migrationGroupId, database.databaseSecurityGroupId,
    ]);
    const appGroup = groups.find(group => group.GroupId === appGroupId);
    const migrationGroup = groups.find(group => group.GroupId === migrationGroupId);
    const databaseGroup = groups.find(group => group.GroupId === database.databaseSecurityGroupId);
    const databasePeers = databaseGroup?.IpPermissions.flatMap(rule =>
        (rule.UserIdGroupPairs ?? []).map(peer => ({ ...rule, UserIdGroupPairs: [peer] }))) ?? [];
    if (!databaseGroup || groups.length !== 3 ||
        groups.some(group => group.VpcId !== database.vpcId || group.OwnerId !== database.account) ||
        [appGroup, migrationGroup].some(group => !group || group.IpPermissions.length ||
            group.IpPermissionsEgress.length !== 1 ||
            !isDatabaseRule(group.IpPermissionsEgress[0], database.databaseSecurityGroupId)) ||
        databasePeers.length !== 2 || databaseGroup.IpPermissions.some(rule => !rule.UserIdGroupPairs?.length) ||
        ![appGroupId, migrationGroupId].every(id => databasePeers.some(rule => isDatabaseRule(rule, id)))) {
        throw new Error("RDS ingress and client egress must use only the authorized security groups on port 5432.");
    }
}
