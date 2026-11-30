module tb;
logic clk;
logic rst_n;
logic en;
logic [15:0] pulse;
logic is_done;

scenario dut (.clk(clk),.rst_n(rst_n),.en(en),.pulse(pulse),.is_done(is_done));
initial begin
clk=0; rst_n=0;
en=1;

#5; clk=1; #5; clk=0; rst_n=1;
for (int tick=1; tick<=4; tick++) begin
case(tick)
1: begin  end
2: begin  end
3: begin  end
4: begin  end

endcase
#5; clk=1; #1;
$display("TAKT %0d %0d", tick, pulse);
#4; clk=0;
end
$finish;
end
endmodule
