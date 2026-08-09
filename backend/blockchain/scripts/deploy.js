const hre = require("hardhat");
const fs = require("fs");
const path = require("path");

async function main() {
  console.log("Deploying SecureMarket contract...");

  // Get the deployer account
  const [deployer] = await hre.ethers.getSigners();
  console.log("Deploying contracts with account:", deployer.address);
  console.log("Account balance:", (await deployer.getBalance()).toString());

  // For testing, we'll deploy a mock CULT token first
  const MockCULTToken = await hre.ethers.getContractFactory("MockCULTToken");
  const cultToken = await MockCULTToken.deploy();
  await cultToken.deployed();
  console.log("Mock CULT Token deployed to:", cultToken.address);

  // Mint some tokens to deployer for testing
  await cultToken.mint(deployer.address, hre.ethers.utils.parseEther("1000000"));
  console.log("Minted 1,000,000 CULT to deployer");

  // Deploy SecureMarket contract
  const SecureMarket = await hre.ethers.getContractFactory("SecureMarket");
  const secureMarket = await SecureMarket.deploy(cultToken.address);
  await secureMarket.deployed();
  console.log("SecureMarket deployed to:", secureMarket.address);

  // Transfer ownership of CULT token to SecureMarket for platform fees (optional)
  // await cultToken.transferOwnership(secureMarket.address);

  // Save deployment info
  const deploymentInfo = {
    network: hre.network.name,
    chainId: hre.network.config.chainId,
    deployer: deployer.address,
    contracts: {
      SecureMarket: {
        address: secureMarket.address,
        abi: SecureMarket.interface.format("json")
      },
      CULTToken: {
        address: cultToken.address,
        abi: MockCULTToken.interface.format("json")
      }
    },
    timestamp: new Date().toISOString()
  };

  const deploymentsDir = path.join(__dirname, "../deployments");
  if (!fs.existsSync(deploymentsDir)) {
    fs.mkdirSync(deploymentsDir, { recursive: true });
  }

  const deploymentFile = path.join(deploymentsDir, `${hre.network.name}-${Date.now()}.json`);
  fs.writeFileSync(deploymentFile, JSON.stringify(deploymentInfo, null, 2));
  console.log("Deployment info saved to:", deploymentFile);

  // Also save latest deployment for easy access
  const latestFile = path.join(deploymentsDir, "latest.json");
  fs.writeFileSync(latestFile, JSON.stringify(deploymentInfo, null, 2));
  console.log("Latest deployment saved to:", latestFile);

  console.log("\n=== DEPLOYMENT SUMMARY ===");
  console.log("SecureMarket:", secureMarket.address);
  console.log("CULTToken:", cultToken.address);
  console.log("Network:", hre.network.name);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });