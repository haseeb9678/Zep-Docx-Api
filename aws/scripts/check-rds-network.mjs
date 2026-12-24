import database from "../rds/development.json" with { type: "json" };

const isGroupId = id => typeof id === "string" && /^sg-[0-9a-f]{17}$/.test(id);
const isDatabaseRule = (rule, peer) =>
    rule.IpProtocol === "tcp" && rule.FromPort === database.port && rule.ToPort === database.port &&
    rule.UserIdGroupPairs?.length === 1 && rule.UserIdGroupPairs[0].GroupId === peer &&
    (!rule.UserIdGroupPairs[0].UserId || rule.UserIdGroupPairs[0].UserId === database.account) &&
    !rule.IpRanges?.length && !rule.Ipv6Ranges?.length && !rule.PrefixListIds?.length;

export function checkRdsNetwork(lambda, awsJson) {
    const { SecurityGroupIds, SubnetIds, Ipv6AllowedForDualStack } = lambda.VpcConfig ?? {};
    const [appGroupId] = SecurityGroupIds ?? [];
    const matchesSubnets = ids => ids.length === database.subnetIds.length &&
        database.subnetIds.every(id => ids.includes(id));
    if (SecurityGroupIds?.length !== 1 || !isGroupId(appGroupId) || appGroupId !== database.applicationSecurityGroupId ||
        Ipv6AllowedForDualStack !== false || !matchesSubnets(SubnetIds ?? [])) {
        throw new Error("Expected the approved Lambda VPC groups and subnets.");
    }

    const { DBInstances: [instance] } = awsJson([
        "rds", "describe-db-instances", "--db-instance-identifier", database.instance,
    ]);
    const databaseGroups = [database.databaseSecurityGroupId, database.operatorDatabaseSecurityGroupId];
    if (!instance || instance.DBInstanceStatus !== "available" || instance.Engine !== "postgres" ||
        instance.PubliclyAccessible !== false || instance.DBName !== database.database ||
        instance.CACertificateIdentifier !== database.caIdentifier ||
        instance.Endpoint.Address !== database.host || instance.Endpoint.Port !== database.port ||
        instance.DBSubnetGroup.VpcId !== database.vpcId ||
        !matchesSubnets(instance.DBSubnetGroup.Subnets.map(subnet => subnet.SubnetIdentifier)) ||
        instance.VpcSecurityGroups.length !== databaseGroups.length ||
        !databaseGroups.every(id => instance.VpcSecurityGroups.some(group =>
            group.VpcSecurityGroupId === id && group.Status === "active"))) {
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
            table.Routes.some(route => route.NatGatewayId || route.GatewayId?.startsWith("igw-"))) {
            throw new Error("The selected subnets must have local VPC routing without internet egress.");
        }
    }

    const { SecurityGroups: groups } = awsJson([
        "ec2", "describe-security-groups", "--group-ids", appGroupId, ...databaseGroups, database.operatorSecurityGroupId,
    ]);
    const appGroup = groups.find(group => group.GroupId === appGroupId);
    const databaseGroup = groups.find(group => group.GroupId === database.databaseSecurityGroupId);
    const operatorGroup = groups.find(group => group.GroupId === database.operatorSecurityGroupId);
    const operatorDatabaseGroup = groups.find(group => group.GroupId === database.operatorDatabaseSecurityGroupId);
    if (!databaseGroup || !appGroup || !operatorGroup || !operatorDatabaseGroup || groups.length !== 4 ||
        groups.some(group => group.VpcId !== database.vpcId || group.OwnerId !== database.account) ||
        appGroup.IpPermissions.length || appGroup.IpPermissionsEgress.length !== 1 ||
        !isDatabaseRule(appGroup.IpPermissionsEgress[0], database.databaseSecurityGroupId) ||
        databaseGroup.IpPermissions.length !== 1 || !isDatabaseRule(databaseGroup.IpPermissions[0], appGroupId) ||
        operatorGroup.IpPermissionsEgress.length !== 1 ||
        !isDatabaseRule(operatorGroup.IpPermissionsEgress[0], database.operatorDatabaseSecurityGroupId) ||
        operatorDatabaseGroup.IpPermissions.length !== 1 ||
        !isDatabaseRule(operatorDatabaseGroup.IpPermissions[0], database.operatorSecurityGroupId)) {
        throw new Error("RDS ingress must match the reviewed Lambda and SSM relay paths.");
    }
}
