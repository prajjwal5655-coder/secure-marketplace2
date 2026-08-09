// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/security/ReentrancyGuard.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";

contract SecureMarket is ReentrancyGuard, Ownable {

    enum OrderState { Active, Shipped, Delivered, Confirmed, Disputed, Refunded, Cancelled }
    enum DeliveryStatus { ReadyForShipment, Shipped, OutForDelivery, Delivered, Confirmed }

    struct OrderItem {
        uint256 itemId;
        string title;
        uint256 price;
        address payable seller;
    }

    struct Order {
        uint256 id;
        address payable buyer;
        OrderItem[] items;
        uint256 totalPrice;
        OrderState state;
        DeliveryStatus deliveryStatus;
        string trackingNumber;
        string carrier;
        uint256 shippedAt;
        uint256 estimatedDelivery;
        uint256 deliveredAt;
        uint256 confirmedAt;
        uint256 createdAt;
        bool buyerConfirmed;
        bool sellerNotified;
    }

    struct Dispute {
        uint256 orderId;
        address raiser;
        string reason;
        DisputeState state;
        uint256 raisedAt;
        uint256 resolvedAt;
    }

    enum DisputeState { Open, UnderReview, ResolvedBuyer, ResolvedSeller, Escalated }

    uint256 public orderCounter;
    uint256 public disputeCounter;
    
    mapping(uint256 => Order) public orders;
    mapping(uint256 => Dispute) public disputes;
    mapping(uint256 => mapping(address => bool)) public hasRaisedDispute;
    
    IERC20 public cultToken;
    uint256 public platformFeePercent = 250; // 2.5%
    
    event OrderCreated(uint256 indexed id, address indexed buyer, uint256 totalPrice, uint256 itemCount);
    event OrderShipped(uint256 indexed id, string trackingNumber, string carrier, uint256 estimatedDelivery);
    event OrderDelivered(uint256 indexed id);
    event OrderConfirmed(uint256 indexed id, address indexed buyer);
    event DisputeRaised(uint256 indexed disputeId, uint256 indexed orderId, address indexed raiser, string reason);
    event DisputeResolved(uint256 indexed disputeId, uint256 indexed orderId, DisputeState resolution);
    event PaymentReleased(uint256 indexed id, address indexed seller, uint256 amount);
    event PlatformFeeCollected(uint256 indexed orderId, uint256 feeAmount);
    event CULTTokenSet(address indexed tokenAddress);
    event PlatformFeeUpdated(uint256 newFeePercent);

    constructor(address _cultToken) Ownable(msg.sender) {
        cultToken = IERC20(_cultToken);
    }

    function setCULTToken(address _cultToken) external onlyOwner {
        cultToken = IERC20(_cultToken);
        emit CULTTokenSet(_cultToken);
    }

    function setPlatformFee(uint256 _feePercent) external onlyOwner {
        require(_feePercent <= 1000, "Fee cannot exceed 10%");
        platformFeePercent = _feePercent;
        emit PlatformFeeUpdated(_feePercent);
    }

    function createOrder(uint256[] calldata _itemIds, string[] calldata _titles, uint256[] calldata _prices, address[] calldata _sellers) external payable nonReentrant {
        require(_itemIds.length == _titles.length && _titles.length == _prices.length && _prices.length == _sellers.length, "Array length mismatch");
        require(_itemIds.length > 0, "At least one item required");
        
        uint256 totalPrice = 0;
        OrderItem[] memory items = new OrderItem[](_itemIds.length);
        
        for (uint256 i = 0; i < _itemIds.length; i++) {
            require(_prices[i] > 0, "Price must be greater than 0");
            require(_sellers[i] != address(0), "Invalid seller address");
            totalPrice += _prices[i];
            items[i] = OrderItem({
                itemId: _itemIds[i],
                title: _titles[i],
                price: _prices[i],
                seller: payable(_sellers[i])
            });
        }
        
        require(msg.value == totalPrice, "Exact total price must be paid");
        
        orderCounter++;
        orders[orderCounter] = Order({
            id: orderCounter,
            buyer: payable(msg.sender),
            items: items,
            totalPrice: totalPrice,
            state: OrderState.Active,
            deliveryStatus: DeliveryStatus.ReadyForShipment,
            trackingNumber: "",
            carrier: "",
            shippedAt: 0,
            estimatedDelivery: 0,
            deliveredAt: 0,
            confirmedAt: 0,
            createdAt: block.timestamp,
            buyerConfirmed: false,
            sellerNotified: false
        });
        
        emit OrderCreated(orderCounter, msg.sender, totalPrice, _itemIds.length);
    }

    function shipOrder(uint256 _orderId, string calldata _trackingNumber, string calldata _carrier, uint256 _estimatedDelivery) external nonReentrant {
        Order storage order = orders[_orderId];
        require(order.id != 0, "Order not found");
        require(order.state == OrderState.Active, "Order not in active state");
        
        // Verify caller is one of the sellers
        bool isSeller = false;
        for (uint256 i = 0; i < order.items.length; i++) {
            if (order.items[i].seller == msg.sender) {
                isSeller = true;
                break;
            }
        }
        require(isSeller, "Only seller can ship order");
        
        order.deliveryStatus = DeliveryStatus.Shipped;
        order.trackingNumber = _trackingNumber;
        order.carrier = _carrier;
        order.shippedAt = block.timestamp;
        order.estimatedDelivery = _estimatedDelivery;
        order.state = OrderState.Shipped;
        
        if (!order.sellerNotified) {
            order.sellerNotified = true;
        }
        
        emit OrderShipped(_orderId, _trackingNumber, _carrier, _estimatedDelivery);
    }

    function markDelivered(uint256 _orderId) external nonReentrant {
        Order storage order = orders[_orderId];
        require(order.id != 0, "Order not found");
        require(order.state == OrderState.Shipped, "Order not shipped");
        
        bool isSeller = false;
        for (uint256 i = 0; i < order.items.length; i++) {
            if (order.items[i].seller == msg.sender) {
                isSeller = true;
                break;
            }
        }
        require(isSeller || msg.sender == order.buyer, "Only seller or buyer can mark delivered");
        
        order.deliveryStatus = DeliveryStatus.Delivered;
        order.deliveredAt = block.timestamp;
        order.state = OrderState.Delivered;
        
        emit OrderDelivered(_orderId);
    }

    function confirmReceipt(uint256 _orderId) external nonReentrant {
        Order storage order = orders[_orderId];
        require(order.id != 0, "Order not found");
        require(order.state == OrderState.Delivered || order.state == OrderState.Shipped, "Order not delivered");
        require(msg.sender == order.buyer, "Only buyer can confirm receipt");
        require(!order.buyerConfirmed, "Receipt already confirmed");
        
        order.buyerConfirmed = true;
        order.confirmedAt = block.timestamp;
        order.state = OrderState.Confirmed;
        order.deliveryStatus = DeliveryStatus.Confirmed;
        
        // Distribute payments to sellers
        for (uint256 i = 0; i < order.items.length; i++) {
            OrderItem storage item = order.items[i];
            uint256 platformFee = (item.price * platformFeePercent) / 10000;
            uint256 sellerAmount = item.price - platformFee;
            
            // Transfer to seller
            (bool success, ) = item.seller.call{value: sellerAmount}("");
            require(success, "Transfer to seller failed");
            emit PaymentReleased(_orderId, item.seller, sellerAmount);
            
            // Collect platform fee
            if (platformFee > 0) {
                (bool feeSuccess, ) = owner().call{value: platformFee}("");
                require(feeSuccess, "Platform fee collection failed");
                emit PlatformFeeCollected(_orderId, platformFee);
            }
        }
        
        emit OrderConfirmed(_orderId, order.buyer);
    }

    function autoConfirmAfterTimeout(uint256 _orderId) external {
        Order storage order = orders[_orderId];
        require(order.id != 0, "Order not found");
        require(order.state == OrderState.Delivered, "Order not delivered");
        require(block.timestamp >= order.deliveredAt + 7 days, "Auto-confirm timeout not reached (7 days)");
        require(!order.buyerConfirmed, "Already confirmed");
        
        order.buyerConfirmed = true;
        order.confirmedAt = block.timestamp;
        order.state = OrderState.Confirmed;
        order.deliveryStatus = DeliveryStatus.Confirmed;
        
        // Distribute payments to sellers (same as confirmReceipt)
        for (uint256 i = 0; i < order.items.length; i++) {
            OrderItem storage item = order.items[i];
            uint256 platformFee = (item.price * platformFeePercent) / 10000;
            uint256 sellerAmount = item.price - platformFee;
            
            (bool success, ) = item.seller.call{value: sellerAmount}("");
            require(success, "Transfer to seller failed");
            emit PaymentReleased(_orderId, item.seller, sellerAmount);
            
            if (platformFee > 0) {
                (bool feeSuccess, ) = owner().call{value: platformFee}("");
                require(feeSuccess, "Platform fee collection failed");
                emit PlatformFeeCollected(_orderId, platformFee);
            }
        }
        
        emit OrderConfirmed(_orderId, order.buyer);
    }

    function raiseDispute(uint256 _orderId, string calldata _reason) external nonReentrant {
        Order storage order = orders[_orderId];
        require(order.id != 0, "Order not found");
        require(order.state != OrderState.Confirmed && order.state != OrderState.Refunded && order.state != OrderState.Cancelled, "Cannot dispute completed order");
        require(msg.sender == order.buyer || isSellerInOrder(_orderId, msg.sender), "Only buyer or seller can raise dispute");
        require(!hasRaisedDispute[_orderId][msg.sender], "Already raised dispute for this order");
        
        disputeCounter++;
        disputes[disputeCounter] = Dispute({
            orderId: _orderId,
            raiser: msg.sender,
            reason: _reason,
            state: DisputeState.Open,
            raisedAt: block.timestamp,
            resolvedAt: 0
        });
        
        hasRaisedDispute[_orderId][msg.sender] = true;
        order.state = OrderState.Disputed;
        
        emit DisputeRaised(disputeCounter, _orderId, msg.sender, _reason);
    }

    function resolveDispute(uint256 _disputeId, DisputeState _resolution) external onlyOwner nonReentrant {
        Dispute storage dispute = disputes[_disputeId];
        require(dispute.orderId != 0, "Dispute not found");
        require(dispute.state == DisputeState.Open || dispute.state == DisputeState.UnderReview, "Dispute already resolved");
        
        dispute.state = _resolution;
        dispute.resolvedAt = block.timestamp;
        
        Order storage order = orders[dispute.orderId];
        
        if (_resolution == DisputeState.ResolvedBuyer) {
            // Refund buyer
            (bool success, ) = order.buyer.call{value: order.totalPrice}("");
            require(success, "Refund failed");
            order.state = OrderState.Refunded;
        } else if (_resolution == DisputeState.ResolvedSeller) {
            // Release to sellers
            for (uint256 i = 0; i < order.items.length; i++) {
                OrderItem storage item = order.items[i];
                uint256 platformFee = (item.price * platformFeePercent) / 10000;
                uint256 sellerAmount = item.price - platformFee;
                
                (bool success, ) = item.seller.call{value: sellerAmount}("");
                require(success, "Transfer to seller failed");
                emit PaymentReleased(dispute.orderId, item.seller, sellerAmount);
                
                if (platformFee > 0) {
                    (bool feeSuccess, ) = owner().call{value: platformFee}("");
                    require(feeSuccess, "Platform fee collection failed");
                    emit PlatformFeeCollected(dispute.orderId, platformFee);
                }
            }
            order.state = OrderState.Confirmed;
            order.buyerConfirmed = true;
            order.confirmedAt = block.timestamp;
        }
        
        emit DisputeResolved(_disputeId, dispute.orderId, _resolution);
    }

    function cancelOrder(uint256 _orderId) external nonReentrant {
        Order storage order = orders[_orderId];
        require(order.id != 0, "Order not found");
        require(order.state == OrderState.Active, "Can only cancel active orders");
        require(msg.sender == order.buyer, "Only buyer can cancel");
        
        order.state = OrderState.Cancelled;
        
        // Refund buyer
        (bool success, ) = order.buyer.call{value: order.totalPrice}("");
        require(success, "Refund failed");
    }

    function isSellerInOrder(uint256 _orderId, address _addr) internal view returns (bool) {
        Order storage order = orders[_orderId];
        for (uint256 i = 0; i < order.items.length; i++) {
            if (order.items[i].seller == _addr) {
                return true;
            }
        }
        return false;
    }

    function getOrder(uint256 _orderId) external view returns (Order memory) {
        return orders[_orderId];
    }

    function getDispute(uint256 _disputeId) external view returns (Dispute memory) {
        return disputes[_disputeId];
    }

    function getOrdersByBuyer(address _buyer) external view returns (uint256[] memory) {
        uint256 count = 0;
        for (uint256 i = 1; i <= orderCounter; i++) {
            if (orders[i].buyer == _buyer) count++;
        }
        uint256[] memory result = new uint256[](count);
        uint256 idx = 0;
        for (uint256 i = 1; i <= orderCounter; i++) {
            if (orders[i].buyer == _buyer) {
                result[idx] = i;
                idx++;
            }
        }
        return result;
    }

    function getOrdersBySeller(address _seller) external view returns (uint256[] memory) {
        uint256 count = 0;
        for (uint256 i = 1; i <= orderCounter; i++) {
            if (isSellerInOrder(i, _seller)) count++;
        }
        uint256[] memory result = new uint256[](count);
        uint256 idx = 0;
        for (uint256 i = 1; i <= orderCounter; i++) {
            if (isSellerInOrder(i, _seller)) {
                result[idx] = i;
                idx++;
            }
        }
        return result;
    }

    function withdrawPlatformFees() external onlyOwner {
        uint256 balance = address(this).balance;
        require(balance > 0, "No balance to withdraw");
        (bool success, ) = owner().call{value: balance}("");
        require(success, "Withdrawal failed");
    }

    // Emergency pause/unpause for critical issues
    bool public paused;
    
    function pause() external onlyOwner {
        paused = true;
    }
    
    function unpause() external onlyOwner {
        paused = false;
    }
    
    modifier whenNotPaused() {
        require(!paused, "Contract paused");
        _;
    }
    
    receive() external payable {}
    
    fallback() external payable {}
}